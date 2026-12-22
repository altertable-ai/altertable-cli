import { describe, expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildMainCommand } from '@/cli.ts';
import {
  formatBashCompletion,
  formatFishCompletion,
  formatZshCompletion,
} from '@/commands/completion/lib/format.ts';
import {
  buildCompletionSpec,
  type CompletionSpec,
} from '@/commands/completion/lib/spec.ts';
import { defineCommand } from '@/lib/command.ts';

function findContext(spec: CompletionSpec, ...segments: string[]) {
  return spec.commands.find(
    context => context.segments.join(' ') === segments.join(' ')
  );
}

function bashQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function fishCommand(words: readonly string[]): string {
  return words
    .map(
      word =>
        `"${word.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('$', '\\$')}"`
    )
    .join(' ');
}

function parseCompletionOutput(output: Uint8Array): string[] {
  return new TextDecoder()
    .decode(output)
    .trim()
    .split('\n')
    .map(line => line.split('\t')[0] ?? '')
    .filter(Boolean);
}

async function runBashCompletion(
  words: string[],
  cwd?: string
): Promise<string[]> {
  const script = formatBashCompletion(buildCompletionSpec(buildMainCommand()));
  const source = `${script}
COMP_WORDS=(${words.map(bashQuote).join(' ')})
COMP_CWORD=${words.length - 1}
COMPREPLY=()
_altertable_completions
printf '%s\\n' "\${COMPREPLY[@]}"
`;
  const result = Bun.spawnSync(['bash', '-c', source], {
    stdout: 'pipe',
    stderr: 'pipe',
    ...(cwd ? { cwd } : {}),
  });
  if (result.exitCode !== 0) {
    throw new Error(new TextDecoder().decode(result.stderr));
  }
  return parseCompletionOutput(result.stdout);
}

async function runZshCompletion(words: string[]): Promise<string[]> {
  const script = formatZshCompletion(buildCompletionSpec(buildMainCommand()));
  const source = `${script}
compadd() {
  local afterSeparator=0
  local argument
  for argument in "$@"; do
    if (( afterSeparator )); then
      print -r -- "\${argument}"
    elif [[ "\${argument}" == "--" ]]; then
      afterSeparator=1
    fi
  done
}
_files() {
  local candidate
  for candidate in \${PREFIX}*(N); do
    compadd -- "\${candidate}"
  done
}
words=(${words.map(bashQuote).join(' ')})
CURRENT=${words.length}
PREFIX="\${words[CURRENT]}"
_altertable
`;
  const result = Bun.spawnSync(['zsh', '-f', '-c', source], {
    stdout: 'pipe',
    stderr: 'pipe',
  });
  if (result.exitCode !== 0) {
    throw new Error(new TextDecoder().decode(result.stderr));
  }
  return parseCompletionOutput(result.stdout);
}

async function runFishCompletion(words: string[]): Promise<string[]> {
  const script = formatFishCompletion(buildCompletionSpec(buildMainCommand()));
  const source = `${script}
complete -C "$argv[1]"
`;
  const result = Bun.spawnSync(
    ['fish', '--no-config', '-c', source, fishCommand(words)],
    {
      stdout: 'pipe',
      stderr: 'pipe',
    }
  );
  if (result.exitCode !== 0) {
    throw new Error(new TextDecoder().decode(result.stderr));
  }
  return parseCompletionOutput(result.stdout);
}

const completionRunners = {
  bash: runBashCompletion,
  fish: runFishCompletion,
  zsh: runZshCompletion,
};

const globalFlagForms = [
  ['--debug'],
  ['-d'],
  ['--json'],
  ['--agent'],
  ['--no-color'],
  ['--profile', 'production'],
  ['--profile=production'],
  ['--connect-timeout', '5'],
  ['--connect-timeout=5'],
  ['--read-timeout', '60'],
  ['--read-timeout=60'],
];

describe('buildCompletionSpec', () => {
  test('lists each command under its name and aliases, sorted', () => {
    const spec = buildCompletionSpec(
      defineCommand({
        metadata: { name: 'altertable' },
        args: {
          json: { type: 'boolean', description: 'Output raw JSON' },
          format: { type: 'enum', options: ['json', 'table'] },
        },
        subcommands: {
          zeta: { metadata: { name: 'zeta', alias: 'beta' } },
          alpha: {
            metadata: { name: 'alpha', description: 'Alpha command' },
            args: { force: { type: 'boolean', alias: 'f' } },
            subcommands: { sub: { metadata: { name: 'sub' } } },
          },
          hidden: { metadata: { name: 'hidden', hidden: true } },
        },
      })
    );

    expect(spec.root.flags).toMatchObject([
      { name: 'format', values: ['json', 'table'], takesValue: true },
      { name: 'json', values: [], takesValue: false },
    ]);
    expect(spec.root.subcommands).toEqual(['alpha', 'beta', 'zeta']);
    expect(spec.commands.map(context => context.segments)).toEqual([
      ['alpha'],
      ['alpha', 'sub'],
      ['beta'],
      ['zeta'],
    ]);
    expect(findContext(spec, 'alpha')).toMatchObject({
      subcommands: ['sub'],
      flags: [{ name: 'force', alias: 'f' }],
    });
  });

  test('covers the public commands and leaves out hidden ones', () => {
    const spec = buildCompletionSpec(buildMainCommand());

    expect(spec.root.subcommands).toEqual(
      expect.arrayContaining(['api', 'catalog', 'query', 'update', 'upgrade'])
    );
    expect(spec.root.subcommands).not.toContain('catalogs');
    expect(findContext(spec, 'catalogs')).toBeUndefined();
    expect(findContext(spec, 'catalog')?.subcommands).toEqual(['create']);
    expect(findContext(spec, 'api')?.subcommands).toEqual(['route', 'spec']);
    expect(findContext(spec, 'api')?.flags.map(flag => flag.name)).toEqual(
      expect.arrayContaining(['field', 'input', 'method', 'raw-field'])
    );
  });

  test('scopes the version flag to the root command', () => {
    const spec = buildCompletionSpec(buildMainCommand());

    expect(spec.root.flags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'help', alias: 'h', scope: 'global' }),
        expect.objectContaining({
          name: 'version',
          alias: 'v',
          scope: 'root-only',
        }),
      ])
    );
  });

  test('extracts finite shell positional values', () => {
    const spec = buildCompletionSpec(buildMainCommand());

    for (const name of ['generate', 'install']) {
      expect(findContext(spec, 'completion', name)?.positionals).toEqual([
        { completion: 'finite', values: ['bash', 'fish', 'zsh'] },
      ]);
    }
  });
});

describe('formatBashCompletion', () => {
  test('includes nested case blocks', async () => {
    const spec = buildCompletionSpec(buildMainCommand());
    const output = formatBashCompletion(spec);
    expect(output).toContain("'api')");
    expect(output).toContain('--method');
    expect(output).toContain('catalog');
  });

  test('includes leaf command flags', async () => {
    const spec = buildCompletionSpec(buildMainCommand());
    const output = formatBashCompletion(spec);
    expect(output).toContain('--raw-field');
    expect(output).toContain('--field');
    expect(output).toContain('--input');
  });

  test('includes flag value completions', async () => {
    const spec = buildCompletionSpec(buildMainCommand());
    const output = formatBashCompletion(spec);
    expect(output).toContain('_altertable_complete_flag_value');
    expect(output).toContain('"--layout=auto,table,line"');
    expect(output).toContain('"--pager=auto,always,never"');
  });

  test('includes finite positional value completions', async () => {
    const output = formatBashCompletion(
      buildCompletionSpec(buildMainCommand())
    );
    expect(output).toContain('compgen -W "bash fish zsh --');
  });

  test('completes finite positionals after command flags', async () => {
    expect(
      await runBashCompletion([
        'altertable',
        'completion',
        'install',
        '--no-rc',
        '',
      ])
    ).toEqual(expect.arrayContaining(['bash', 'fish', 'zsh']));
  });

  test('preserves whitespace in file and directory candidates', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'altertable-bash-completion-'));
    writeFileSync(join(cwd, 'order data.csv'), '');
    mkdirSync(join(cwd, 'order exports'));

    try {
      expect(
        await runBashCompletion(['altertable', 'upload', 'order'], cwd)
      ).toEqual(expect.arrayContaining(['order data.csv', 'order exports']));
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe('formatFishCompletion', () => {
  test('escapes backslashes and apostrophes in descriptions', async () => {
    const spec = buildCompletionSpec(
      defineCommand({
        metadata: { name: 'altertable' },
        args: {
          output: {
            type: 'string',
            description: "Write to C:\\Users\\O'Brien",
          },
        },
      })
    );

    expect(formatFishCompletion(spec)).toContain(
      " -d 'Write to C:\\\\Users\\\\O\\'Brien'"
    );
  });

  test('includes scoped leaf flag completions', async () => {
    const spec = buildCompletionSpec(buildMainCommand());
    const output = formatFishCompletion(spec);
    expect(output).toContain('-l field');
  });

  test('includes flag value completions', async () => {
    const spec = buildCompletionSpec(buildMainCommand());
    const output = formatFishCompletion(spec);
    expect(output).toContain(
      '-l layout -d \'Human layout: auto, table, or line\' -f -r -a "auto table line"'
    );
  });

  test('includes finite positional value completions', async () => {
    const output = formatFishCompletion(
      buildCompletionSpec(buildMainCommand())
    );
    expect(output).toContain('-a "bash fish zsh"');
  });
});

describe('formatZshCompletion', () => {
  test('includes leaf flag completions', async () => {
    const spec = buildCompletionSpec(buildMainCommand());
    const output = formatZshCompletion(spec);
    expect(output).toContain('--field');
    expect(output).toContain('--input');
  });

  test('includes flag value completions', async () => {
    const spec = buildCompletionSpec(buildMainCommand());
    const output = formatZshCompletion(spec);
    expect(output).toContain('"--layout=auto,table,line"');
    expect(output).toContain('"--pager=auto,always,never"');
  });

  test('includes finite positional value completions', async () => {
    const output = formatZshCompletion(buildCompletionSpec(buildMainCommand()));
    expect(output).toContain('_altertable_add_words bash fish zsh');
  });
});

describe('executable shell completion contract', () => {
  for (const [shell, runCompletion] of Object.entries(completionRunners)) {
    const shellTest = test.skipIf(Bun.which(shell) === null);

    shellTest(`${shell} routes direct operands to trailing flags`, async () => {
      expect(
        await runCompletion(['altertable', 'query', 'SELECT 1', '--'])
      ).toContain('--layout');
      expect(
        await runCompletion([
          'altertable',
          'append',
          '{"event":"checkout"}',
          '--',
        ])
      ).toContain('--to');
      expect(
        await runCompletion(['altertable', 'api', '/whoami', '--'])
      ).toContain('--method');
    });

    shellTest(
      `${shell} resolves nested commands without raw word indexes`,
      async () => {
        const candidates = await runCompletion([
          'altertable',
          '--json',
          'query',
          'show',
          'qry_1',
          '--',
        ]);
        expect(candidates).toContain('--profile');
        expect(candidates).not.toContain('--layout');
      }
    );

    shellTest(
      `${shell} treats query show as a subcommand, not a SQL direct operand`,
      async () => {
        const showLeaf = await runCompletion([
          'altertable',
          'query',
          'show',
          '--layout',
          'table',
          '--',
        ]);
        expect(showLeaf).not.toContain('--columns');
        expect(showLeaf).not.toContain('--layout');

        const directSql = await runCompletion([
          'altertable',
          'query',
          'SELECT 1',
          '--',
        ]);
        expect(directSql).toContain('--columns');
        expect(directSql).toContain('--layout');

        const nested = await runCompletion([
          'altertable',
          'query',
          'show',
          'qry_1',
          '--',
        ]);
        expect(nested).not.toContain('--columns');
        expect(nested).not.toContain('--layout');
      }
    );

    shellTest(
      `${shell} completes and exhausts finite positional values`,
      async () => {
        expect(
          await runCompletion([
            'altertable',
            'completion',
            'install',
            '--no-rc',
            '',
          ])
        ).toEqual(expect.arrayContaining(['bash', 'fish', 'zsh']));

        const exhausted = await runCompletion([
          'altertable',
          'completion',
          'install',
          'zsh',
          '',
        ]);
        for (const shellValue of ['bash', 'fish', 'zsh']) {
          expect(exhausted).not.toContain(shellValue);
        }
        expect(
          await runCompletion([
            'altertable',
            'completion',
            'install',
            'zsh',
            '--',
          ])
        ).toContain('--no-rc');
      }
    );

    shellTest(
      `${shell} composes flags with pending positional candidates`,
      async () => {
        const candidates = await runCompletion([
          'altertable',
          'completion',
          'install',
          '--',
        ]);
        expect(candidates).toEqual(
          expect.arrayContaining(['--no-rc', '--json', '--profile', '--help'])
        );
        expect(candidates).not.toContain('--version');
        expect(await runCompletion(['altertable', '--'])).toContain(
          '--version'
        );
      }
    );

    shellTest(`${shell} completes file positionals`, async () => {
      expect(
        await runCompletion(['altertable', 'upload', 'package.j'])
      ).toContain('package.json');
      expect(
        await runCompletion(['altertable', 'upsert', 'package.j'])
      ).toContain('package.json');
    });

    shellTest(
      `${shell} handles global flags in every position and equals values`,
      async () => {
        for (const globalFlag of globalFlagForms) {
          const invocations = [
            ['altertable', ...globalFlag, 'completion', 'generate', ''],
            ['altertable', 'completion', ...globalFlag, 'generate', ''],
            ['altertable', 'completion', 'generate', ...globalFlag, ''],
          ];
          for (const invocation of invocations) {
            expect(await runCompletion(invocation)).toEqual(
              expect.arrayContaining(['bash', 'fish', 'zsh'])
            );
          }
        }
      }
    );

    shellTest(`${shell} completes finite flag values`, async () => {
      expect(
        await runCompletion(['altertable', 'query', '--layout', ''])
      ).toEqual(expect.arrayContaining(['auto', 'table', 'line']));
    });

    shellTest(`${shell} honors the option separator`, async () => {
      expect(
        await runCompletion(['altertable', 'completion', 'generate', '--', ''])
      ).toEqual(expect.arrayContaining(['bash', 'fish', 'zsh']));
      expect(
        await runCompletion([
          'altertable',
          'query',
          '--layout=table',
          '--',
          'show',
          '',
        ])
      ).not.toContain('show');
    });
  }
});
