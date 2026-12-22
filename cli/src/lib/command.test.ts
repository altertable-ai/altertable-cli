import { describe, expect, test } from 'bun:test';

import { executeCommand } from '@/lib/command-parser.ts';
import { defineCommand } from '@/lib/command.ts';
import { CommandParseError } from '@/lib/errors.ts';
import { createCliRuntime } from '@/lib/runtime.ts';
import { runWithCliRuntime } from '@/test-utils/runtime.ts';

describe('command composition', () => {
  test('defineCommand preserves the declarative command object', () => {
    const definition = { metadata: { name: 'leaf' } };

    expect(defineCommand(definition)).toBe(definition);
  });

  test('dispatches a declarative command with injected runtime', async () => {
    const runtime = createCliRuntime({
      debug: false,
      json: false,
      agent: false,
    });
    let receivedRuntime: unknown;
    let executionIsStable = false;
    const leaf = defineCommand({
      metadata: { name: 'leaf' },
      run(context) {
        receivedRuntime = context.runtime;
        executionIsStable = context.execution === context.execution;
      },
    });
    const definition = { metadata: { name: 'root' }, subcommands: { leaf } };

    const root = defineCommand(definition);

    expect(root).toBe(definition);
    await runWithCliRuntime(runtime, () => executeCommand(root, ['leaf']));
    expect(receivedRuntime).toBe(runtime);
    expect(executionIsStable).toBe(true);
  });

  test('types parsed arguments from their declaration', async () => {
    const received: unknown[] = [];
    const leaf = defineCommand({
      metadata: { name: 'leaf' },
      args: {
        id: { type: 'positional', description: 'Id', required: true },
        mode: {
          type: 'enum',
          description: 'Mode',
          options: ['create', 'append'],
          default: 'create',
        },
        note: { type: 'string', description: 'Note' },
        tag: { type: 'string', description: 'Tag', repeatable: true },
        force: { type: 'boolean', description: 'Force' },
      },
      run({ args }) {
        const id: string = args.id;
        const mode: 'create' | 'append' = args.mode;
        // @ts-expect-error An optional flag may be absent.
        const note: string = args.note;
        const tags: string[] | undefined = args.tag;
        const force: boolean | undefined = args.force;
        // @ts-expect-error Undeclared arguments are not readable.
        void args.undeclared;
        received.push(id, mode, note, tags, force);
      },
    });
    const root = defineCommand({
      metadata: { name: 'root' },
      subcommands: { leaf },
    });

    await runWithCliRuntime(
      createCliRuntime({ debug: false, json: false, agent: false }),
      () =>
        executeCommand(root, [
          'leaf',
          'APP-1',
          '--tag',
          'revenue',
          '--tag',
          'growth',
        ])
    );

    expect(received).toEqual([
      'APP-1',
      'create',
      undefined,
      ['revenue', 'growth'],
      undefined,
    ]);
  });

  test("returns a completed command's requested exit code", async () => {
    const runtime = createCliRuntime({
      debug: false,
      json: false,
      agent: false,
    });
    const root = defineCommand({
      subcommands: {
        check: defineCommand({
          run() {
            return { exitCode: 1 };
          },
        }),
      },
    });

    const result = await runWithCliRuntime(runtime, () =>
      executeCommand(root, ['check'])
    );

    expect(result.exitCode).toBe(1);
  });

  test('parses global and command flags in every position', async () => {
    const runtime = createCliRuntime({
      debug: false,
      json: false,
      agent: false,
    });
    const received: Array<Record<string, unknown>> = [];
    const leaf = defineCommand({
      metadata: { name: 'leaf' },
      args: {
        mode: {
          type: 'enum',
          alias: 'm',
          options: ['fast', 'safe'],
          default: 'safe',
        },
        tag: { type: 'string', alias: 't', repeatable: true },
        value: { type: 'positional', required: true },
      },
      run({ args }) {
        received.push(args);
      },
    });
    const root = defineCommand({
      args: {
        json: { type: 'boolean', flagScope: 'global' },
        profile: { type: 'string', flagScope: 'global' },
      },
      subcommands: { leaf },
    });

    await runWithCliRuntime(runtime, () =>
      executeCommand(root, [
        '--profile',
        'staging',
        'leaf',
        'payload',
        '-t',
        'one',
        '--json',
        '--tag=two',
        '-m=fast',
      ])
    );

    expect(received).toEqual([
      expect.objectContaining({
        profile: 'staging',
        json: true,
        mode: 'fast',
        tag: ['one', 'two'],
        value: 'payload',
      }),
    ]);
  });

  test('does not consume recognized flags as option values', async () => {
    const runtime = createCliRuntime({
      debug: false,
      json: false,
      agent: false,
    });
    const leaf = defineCommand({
      metadata: { name: 'leaf' },
      args: {
        columns: { type: 'string', alias: 'c' },
        force: { type: 'boolean' },
        value: { type: 'positional', required: true },
      },
    });
    const root = defineCommand({
      args: {
        json: { type: 'boolean', flagScope: 'global' },
        profile: { type: 'string', flagScope: 'global' },
      },
      subcommands: { leaf },
    });

    for (const rawArgs of [
      ['leaf', 'value', '--columns', '--json'],
      ['leaf', 'value', '-c', '--json'],
      ['leaf', '--profile', '--force', 'value'],
    ]) {
      expect(
        runWithCliRuntime(runtime, () => executeCommand(root, rawArgs))
      ).rejects.toThrow(/^Missing value for/);
    }
  });

  test('binds single-character aliases as short flags and longer ones as long flags', async () => {
    const runtime = createCliRuntime({
      debug: false,
      json: false,
      agent: false,
    });
    const received: string[] = [];
    const root = defineCommand({
      subcommands: {
        leaf: defineCommand({
          args: {
            'service-account': { type: 'string', alias: 'svc' },
            columns: { type: 'string', alias: 'c' },
          },
          run({ args }) {
            received.push(
              `${String(args['service-account'])}/${String(args.columns)}`
            );
          },
        }),
      },
    });

    for (const rawArgs of [
      ['leaf', '--service-account', 'bot', '--columns', 'a'],
      ['leaf', '--svc', 'bot', '-c', 'a'],
      ['leaf', '--svc=bot', '-c=a'],
    ]) {
      await runWithCliRuntime(runtime, () => executeCommand(root, rawArgs));
    }

    expect(received).toEqual(['bot/a', 'bot/a', 'bot/a']);
    // A long alias is not also bound as a single-dash flag.
    expect(
      runWithCliRuntime(runtime, () =>
        executeCommand(root, ['leaf', '-svc', 'bot'])
      )
    ).rejects.toThrow('Unknown option -svc');
  });

  test('accepts an option-like value when it is explicit', async () => {
    const runtime = createCliRuntime({
      debug: false,
      json: false,
      agent: false,
    });
    let received = '';
    const root = defineCommand({
      args: { json: { type: 'boolean', flagScope: 'global' } },
      subcommands: {
        leaf: defineCommand({
          args: {
            columns: { type: 'string' },
            value: { type: 'positional', required: true },
          },
          run({ args }) {
            received = String(args.columns);
          },
        }),
      },
    });

    await runWithCliRuntime(runtime, () =>
      executeCommand(root, ['leaf', 'value', '--columns=--json'])
    );

    expect(received).toBe('--json');
  });

  test('selects subcommands by name or alias, and only before an operand', async () => {
    const runtime = createCliRuntime({
      debug: false,
      json: false,
      agent: false,
    });
    const calls: string[] = [];
    const parent = defineCommand({
      metadata: { name: 'query', alias: 'q' },
      args: {
        statement: {
          type: 'positional',
          required: false,
          directRequired: true,
        },
        note: { type: 'positional', required: false },
      },
      subcommands: {
        show: defineCommand({
          metadata: { name: 'show' },
          args: { id: { type: 'positional', required: true } },
          run({ args }) {
            calls.push(`subcommand:${String(args.id)}`);
          },
        }),
      },
      run({ args }) {
        calls.push(`direct:${String(args.statement)}:${String(args.note)}`);
      },
    });
    const root = defineCommand({ subcommands: { query: parent } });

    await runWithCliRuntime(runtime, async () => {
      await executeCommand(root, ['q', 'show', 'query-1']);
      await executeCommand(root, ['query', 'SELECT 1', 'show']);
      await executeCommand(root, ['query', '--', 'show']);
    });

    expect(calls).toEqual([
      'subcommand:query-1',
      'direct:SELECT 1:show',
      'direct:show:undefined',
    ]);
  });

  test('honors the option separator and validates the invocation contract', async () => {
    const runtime = createCliRuntime({
      debug: false,
      json: false,
      agent: false,
    });
    let received = '';
    const root = defineCommand({
      args: {
        version: { type: 'boolean', alias: 'v', flagScope: 'root-only' },
      },
      subcommands: {
        leaf: defineCommand({
          metadata: { name: 'leaf' },
          args: { value: { type: 'positional', required: true } },
          run({ args }) {
            received = String(args.value);
          },
        }),
      },
    });

    await runWithCliRuntime(runtime, () =>
      executeCommand(root, ['leaf', '--', '--literal'])
    );
    expect(received).toBe('--literal');

    expect(
      runWithCliRuntime(runtime, () => executeCommand(root, ['--', 'leaf']))
    ).rejects.toThrow('Unknown command leaf.');
    expect(
      runWithCliRuntime(runtime, () =>
        executeCommand(root, ['leaf', 'value', '--version'])
      )
    ).rejects.toBeInstanceOf(CommandParseError);
    expect(
      runWithCliRuntime(runtime, () =>
        executeCommand(root, ['leaf', 'value', 'extra'])
      )
    ).rejects.toThrow('Unexpected argument: extra.');
  });

  test('warns on stderr for each deprecated command and flag passed', async () => {
    const runtime = createCliRuntime({
      debug: false,
      json: false,
      agent: false,
    });
    const stderr: string[] = [];
    runtime.output.writeStderr = line => stderr.push(line);
    const received: Array<Record<string, unknown>> = [];
    const leaf = defineCommand({
      metadata: { name: 'leaf', deprecated: 'Use altertable other.' },
      args: {
        legacy: { type: 'string', alias: 'l', deprecated: 'Drop it.' },
        current: { type: 'boolean' },
      },
      run({ args }) {
        received.push(args);
      },
    });
    const root = defineCommand({
      metadata: { name: 'altertable' },
      args: { old: { type: 'boolean', deprecated: 'It has no effect.' } },
      subcommands: { group: defineCommand({ subcommands: { leaf } }) },
    });

    await runWithCliRuntime(runtime, () =>
      executeCommand(root, ['group', 'leaf', '-l', 'x', '--current', '--old'])
    );

    expect(stderr).toEqual([
      '[WARN] altertable group leaf is deprecated. Use altertable other.',
      '[WARN] --legacy is deprecated. Drop it.',
      '[WARN] --old is deprecated. It has no effect.',
    ]);
    expect(received).toEqual([{ legacy: 'x', current: true, old: true }]);

    stderr.length = 0;
    await runWithCliRuntime(runtime, () =>
      executeCommand(root, ['group', 'leaf', '--current'])
    );
    expect(stderr).toEqual([
      '[WARN] altertable group leaf is deprecated. Use altertable other.',
    ]);

    stderr.length = 0;
    runtime.context = { ...runtime.context, json: true };
    await runWithCliRuntime(runtime, () =>
      executeCommand(root, ['group', 'leaf', '--legacy', 'x'])
    );
    expect(stderr.map(line => JSON.parse(line))).toEqual([
      {
        warning: true,
        code: 'deprecated',
        message: 'altertable group leaf is deprecated. Use altertable other.',
      },
      {
        warning: true,
        code: 'deprecated',
        message: '--legacy is deprecated. Drop it.',
      },
    ]);
  });

  test('only lets optional flags be deprecated', () => {
    defineCommand({
      args: {
        // @ts-expect-error a required flag cannot be deprecated
        required: { type: 'string', required: true, deprecated: 'x' },
        // @ts-expect-error a flag with a default cannot be deprecated
        defaulted: { type: 'string', default: 'a', deprecated: 'x' },
        // @ts-expect-error a positional cannot be deprecated
        operand: { type: 'positional', deprecated: 'x' },
      },
    });
  });
});
