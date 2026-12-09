#!/usr/bin/env bun
/**
 * Capture an Altertable CLI transcript for a pull request, optionally before and after.
 *
 *   bun .agents/skills/terminal-media/scripts/capture.ts --name profile-list [--before] [--base origin/main] -- profile list
 *
 * Runs `bin/altertable <args>` with a throwaway config home, no color, and 100 columns, with
 * stdout and stderr interleaved as a person sees them. Agent mode is off unless the arguments
 * pass `--agent` or `--json`. `--before` also runs the same command on the merge base with
 * `--base` in a temporary worktree. Writes NAME.md to the Git dir's `terminal-media/` folder and
 * prints its path. ALTERTABLE_* variables from the caller pass through, so the local mock works.
 */
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const separator = Bun.argv.indexOf('--');
if (separator === -1) fail('Pass the CLI arguments after --.');
const commandArgs = Bun.argv.slice(separator + 1);
const { values } = parseArgs({
  args: Bun.argv.slice(2, separator),
  options: {
    name: { type: 'string' },
    before: { type: 'boolean', default: false },
    base: { type: 'string', default: 'origin/main' },
  },
});
if (!values.name || !/^[a-z0-9-]+$/.test(values.name)) {
  fail('Pass --name with lowercase letters, digits, and dashes.');
}

const root = git('rev-parse', '--show-toplevel');
const outputDirectory = git(
  'rev-parse',
  '--path-format=absolute',
  '--git-path',
  'terminal-media'
);
mkdirSync(outputDirectory, { recursive: true });

const sections: string[] = [];
if (values.before) {
  const mergeBase = git('merge-base', values.base, 'HEAD');
  const checkout = mkdtempSync(join(tmpdir(), 'terminal-media-'));
  try {
    git('worktree', 'add', '--detach', checkout, mergeBase);
    symlinkSync(
      join(root, 'cli/node_modules'),
      join(checkout, 'cli/node_modules')
    );
    sections.push(render(`Before (${values.base})`, await run(checkout)));
  } finally {
    git('worktree', 'remove', '--force', checkout);
    rmSync(checkout, { recursive: true, force: true });
  }
}
sections.push(render(values.before ? 'After' : 'Output', await run(root)));

const file = join(outputDirectory, `${values.name}.md`);
writeFileSync(file, `${sections.join('\n\n')}\n`);
console.log(file);

async function run(
  checkout: string
): Promise<{ text: string; exitCode: number }> {
  const configHome = mkdtempSync(join(tmpdir(), 'altertable-config-'));
  const passthrough = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => key.startsWith('ALTERTABLE_'))
  );
  const structured = commandArgs.some(
    arg => arg === '--agent' || arg === '--json'
  );
  const args = structured ? commandArgs : ['--no-agent', ...commandArgs];
  try {
    const child = Bun.spawn(
      ['sh', '-c', '"$0" "$@" 2>&1', join(checkout, 'bin/altertable'), ...args],
      {
        cwd: checkout,
        env: {
          PATH: process.env.PATH ?? '',
          HOME: configHome,
          ...passthrough,
          ALTERTABLE_CONFIG_HOME: configHome,
          ALTERTABLE_SECRET_BACKEND: 'file',
          NO_COLOR: '1',
          COLUMNS: '100',
        },
        stdin: 'ignore',
        stdout: 'pipe',
      }
    );
    const text = await new Response(child.stdout).text();
    const exitCode = await child.exited;
    return {
      text: text
        .replaceAll(configHome, '$ALTERTABLE_CONFIG_HOME')
        .replaceAll(checkout, '.'),
      exitCode,
    };
  } finally {
    rmSync(configHome, { recursive: true, force: true });
  }
}

function render(
  title: string,
  { text, exitCode }: { text: string; exitCode: number }
): string {
  const status = exitCode === 0 ? '' : `\n[exit ${exitCode}]`;
  return `**${title}**\n\n\`\`\`console\n$ altertable ${commandArgs.join(' ')}\n${text.trimEnd()}${status}\n\`\`\``;
}

function git(...args: string[]): string {
  const result = Bun.spawnSync(['git', ...args], { stderr: 'pipe' });
  if (result.exitCode !== 0)
    fail(`git ${args.join(' ')} failed: ${result.stderr.toString().trim()}`);
  return result.stdout.toString().trim();
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
