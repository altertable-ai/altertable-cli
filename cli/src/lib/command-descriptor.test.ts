import { describe, expect, test } from 'bun:test';

import { buildMainCommand } from '@/cli.ts';
import { buildCompletionSpec } from '@/commands/completion/lib/spec.ts';
import {
  describeCommand,
  validateCommandDescriptor,
  visibleCommandDescriptors,
  type CommandArgumentDescriptor,
  type ResolvedCommandMetadata,
} from '@/lib/command-descriptor.ts';
import { resolveCommandSelection } from '@/lib/command-parser.ts';
import { defineCommand, type Command } from '@/lib/command.ts';
import { buildStructuredHelp, renderAltertableUsage } from '@/lib/usage.ts';

function structuredArgumentContract(argument: CommandArgumentDescriptor) {
  return {
    name: argument.name,
    aliases: argument.aliases,
    type: argument.type,
    required: argument.required,
    description: argument.description,
    scope: argument.scope,
    ...(argument.default !== undefined ? { default: argument.default } : {}),
    ...(argument.values.length > 0 ? { values: argument.values } : {}),
  };
}

function expectHelpMatchesDescriptor(
  command: Command,
  root: Command,
  commandPath: string[] = []
): void {
  const descriptor = describeCommand(command);
  const help = buildStructuredHelp({ command, commandPath }, root);
  const humanHelp = renderAltertableUsage({ command, commandPath });
  const compactHumanHelp = humanHelp.replace(/\s+/g, '');
  const commandArguments = descriptor.arguments.map(structuredArgumentContract);
  const visibleSubcommands = visibleCommandDescriptors(descriptor.subcommands);
  const isRoot = command === root;

  expect(help).toMatchObject({
    description: descriptor.metadata.description,
    aliases: descriptor.metadata.aliases,
    examples: descriptor.metadata.examples,
    arguments: commandArguments.filter(
      argument => argument.type === 'positional'
    ),
    options: isRoot
      ? []
      : commandArguments.filter(argument => argument.type !== 'positional'),
    global_options: describeCommand(root)
      .arguments.filter(argument => isRoot || argument.scope === 'global')
      .map(structuredArgumentContract),
    subcommands: visibleSubcommands.map(child => ({
      name: child.key,
      aliases: child.metadata.aliases,
      description: child.metadata.description,
    })),
  });

  for (const argument of descriptor.arguments) {
    if (argument.type === 'positional') {
      const values =
        argument.values.length > 0
          ? argument.values
          : [argument.valueHint ?? argument.name];
      for (const value of values) {
        expect(humanHelp).toContain(value.toUpperCase());
      }
    } else {
      expect(humanHelp).toContain(`--${argument.name}`);
    }
  }
  for (const child of visibleSubcommands) {
    expect(humanHelp).toContain(child.key);
  }
  for (const example of descriptor.metadata.examples) {
    expect(compactHumanHelp).toContain(example.replace(/\s+/g, ''));
  }

  for (const child of visibleSubcommands) {
    expectHelpMatchesDescriptor(command.subcommands![child.key]!, root, [
      ...commandPath,
      child.key,
    ]);
  }
}

describe('command descriptor', () => {
  test('normalizes the shared command presentation contract', async () => {
    const command = defineCommand({
      metadata: {
        name: 'inspect',
        alias: ['show', 'get'],
        description: 'Inspect a resource.',
        examples: ['altertable inspect resource'],
        hidden: true,
        commandGroup: 'platform',
      },
    });

    const expected = {
      name: 'inspect',
      aliases: ['show', 'get'],
      description: 'Inspect a resource.',
      examples: ['altertable inspect resource'],
      hidden: true,
      commandGroup: 'platform',
      invocations: ['direct'],
    } satisfies ResolvedCommandMetadata;
    expect(describeCommand(command).metadata).toEqual(expected);
  });

  test('hides deprecated commands and flags from every surface', async () => {
    const command = defineCommand({
      metadata: { name: 'altertable' },
      args: {
        legacy: { type: 'string', deprecated: 'Drop it.' },
        current: { type: 'string', description: 'Current flag' },
      },
      subcommands: {
        old: defineCommand({
          metadata: { name: 'old', deprecated: 'Use new.' },
        }),
        new: defineCommand({ metadata: { name: 'new' } }),
      },
    });

    const descriptor = describeCommand(command);

    expect(descriptor.arguments.map(argument => argument.name)).toEqual([
      'current',
    ]);
    expect(
      visibleCommandDescriptors(descriptor.subcommands).map(
        subcommand => subcommand.metadata.name
      )
    ).toEqual(['new']);
  });

  test('normalizes metadata, arguments, and child commands together', async () => {
    const command = defineCommand({
      metadata: {
        name: 'completion',
        description: 'Manage completion.',
      },
      args: {
        shell: {
          type: 'positional',
          description: 'Shell name',
          values: ['bash', 'fish', 'zsh'],
          required: true,
        },
        output: {
          type: 'enum',
          alias: ['o'],
          description: 'Output mode',
          options: ['script', 'path'],
          default: 'script',
        },
      },
      subcommands: {
        install: defineCommand({
          metadata: { name: 'install', alias: 'add' },
        }),
      },
    });

    const descriptor = describeCommand(command);

    expect(descriptor.metadata).toMatchObject({
      name: 'completion',
      description: 'Manage completion.',
    });
    expect(descriptor.arguments).toEqual([
      {
        name: 'shell',
        aliases: [],
        type: 'positional',
        description: 'Shell name',
        required: true,
        requiredExplicitly: true,
        repeatable: false,
        scope: 'command',
        values: ['bash', 'fish', 'zsh'],
        positionalCompletion: 'finite',
      },
      {
        name: 'output',
        aliases: ['o'],
        type: 'enum',
        description: 'Output mode',
        required: false,
        requiredExplicitly: true,
        repeatable: false,
        scope: 'command',
        values: ['script', 'path'],
        default: 'script',
      },
    ]);
    expect(descriptor.subcommands).toHaveLength(1);
    expect(descriptor.subcommands[0]).toMatchObject({
      key: 'install',
      metadata: { name: 'install', aliases: ['add'] },
      arguments: [],
      subcommands: [],
    });
    expect(JSON.parse(JSON.stringify(descriptor))).toEqual(descriptor);
  });

  test('keeps human help, structured help, and completion aligned with the descriptor', () => {
    const command = buildMainCommand();
    const root = describeCommand(command);

    expect(() => validateCommandDescriptor(root)).not.toThrow();
    expectHelpMatchesDescriptor(command, command);
    expect(buildCompletionSpec(command).root).toMatchObject({
      subcommands: visibleCommandDescriptors(root.subcommands)
        .flatMap(child => [child.key, ...child.metadata.aliases])
        .sort((left, right) => left.localeCompare(right)),
      flags: root.arguments
        .map(({ name, values, scope }) => ({ name, values, scope }))
        .sort((left, right) => left.name.localeCompare(right.name)),
    });
  });

  test('marks profile env name as an optional runtime operand', () => {
    const root = buildMainCommand();
    const selection = resolveCommandSelection(root, ['profile', 'env']);

    expect(describeCommand(selection.command).arguments).toEqual([
      expect.objectContaining({
        name: 'name',
        required: false,
        requiredExplicitly: true,
      }),
    ]);
    expect(renderAltertableUsage(selection)).toContain('[NAME]');
    expect(buildStructuredHelp(selection, root).arguments).toEqual([
      expect.objectContaining({ name: 'name', required: false }),
    ]);
  });

  test('reports operands of a command group as required for direct invocation', async () => {
    const root = describeCommand(buildMainCommand());
    const query = root.subcommands.find(command => command.key === 'query');
    const append = root.subcommands.find(command => command.key === 'append');

    expect(query?.arguments).toContainEqual(
      expect.objectContaining({
        name: 'statement',
        required: true,
      })
    );
    expect(append?.arguments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'data',
          required: true,
        }),
        expect.objectContaining({
          name: 'to',
          required: true,
        }),
      ])
    );
  });

  test('reports descriptor invariant violations together', async () => {
    const descriptor = describeCommand(
      defineCommand({
        metadata: { name: 'altertable' },
        subcommands: {
          registered: defineCommand({
            metadata: { name: 'canonical' },
            args: {
              value: {
                type: 'positional',
                description: 'Runtime-optional value',
              },
            },
          }),
        },
      })
    );

    expect(() => validateCommandDescriptor(descriptor)).toThrow(
      /registry key "registered" must match canonical name "canonical"/
    );
    expect(() => validateCommandDescriptor(descriptor)).toThrow(
      /visible root command must declare a help group/
    );
    expect(() => validateCommandDescriptor(descriptor)).toThrow(
      /positional requiredness must be explicit/
    );
  });
});
