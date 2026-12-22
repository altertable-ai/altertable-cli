import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { Stats } from 'node:fs';
import {
  lstat,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

import {
  formatBashCompletion,
  formatFishCompletion,
  formatZshCompletion,
} from '@/commands/completion/lib/format.ts';
import {
  buildCompletionSpec,
  type CompletionSpec,
} from '@/commands/completion/lib/spec.ts';
import type { Command } from '@/lib/command.ts';
import { readEnv } from '@/lib/env.ts';
import { CliError, isErrnoError } from '@/lib/errors.ts';
import { homeDir, configHome, dataHome } from '@/lib/user-directories.ts';
import {
  document,
  rows,
  section,
  span,
  text,
  type DisplayText,
} from '@/ui/document.ts';
import { renderDocumentText } from '@/ui/renderers/terminal.ts';

export type GetRootCommand = () => Command;
export const SUPPORTED_SHELLS = ['bash', 'fish', 'zsh'] as const;
export type SupportedShell = (typeof SUPPORTED_SHELLS)[number];
export type InstallResult = {
  shell: SupportedShell;
  completionPath: string;
  rcPath?: string;
  rcUpdated: boolean;
  startupAction: 'updated' | 'skipped' | 'not-needed';
};

type InstallTarget = { completionPath: string; rcPath?: string };
type InstallOptions = { updateRc?: boolean };

const START_MARKER = '# >>> altertable completion >>>';
const END_MARKER = '# <<< altertable completion <<<';
const COMPLETION_DOCS_URL =
  'https://github.com/altertable-ai/altertable-cli#shell-completion';
export const COMPLETION_GUIDANCE = {
  install: 'altertable completion install',
  installShell: 'altertable completion install zsh',
  manual: 'altertable completion generate zsh',
  docs: COMPLETION_DOCS_URL,
};

export function isSupportedShell(shell: string): shell is SupportedShell {
  return SUPPORTED_SHELLS.includes(shell as SupportedShell);
}

function formatSupportedShells(): string {
  return SUPPORTED_SHELLS.join(', ');
}

function getShellName(shellPath: string): string {
  return basename(shellPath).toLowerCase();
}

export function resolveShell(shell: unknown): SupportedShell {
  if (typeof shell === 'string' && shell.length > 0) {
    const explicitShell = getShellName(shell);
    if (isSupportedShell(explicitShell)) return explicitShell;
    throw new CliError(
      `Unsupported shell: ${shell}. Use ${formatSupportedShells()}.`
    );
  }

  const envShell = readEnv('SHELL');
  const detectedShell = envShell ? getShellName(envShell) : '';
  if (isSupportedShell(detectedShell)) return detectedShell;
  throw new CliError(
    `Could not detect a supported shell. Pass one of: ${formatSupportedShells()}.`
  );
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function installTarget(shell: SupportedShell): InstallTarget {
  if (shell === 'bash') {
    return {
      completionPath: join(
        dataHome(),
        'bash-completion',
        'completions',
        'altertable'
      ),
      rcPath: join(homeDir(), '.bashrc'),
    };
  }
  if (shell === 'zsh') {
    return {
      completionPath: join(dataHome(), 'zsh', 'site-functions', '_altertable'),
      rcPath: join(homeDir(), '.zshrc'),
    };
  }
  return {
    completionPath: join(
      configHome(),
      'fish',
      'completions',
      'altertable.fish'
    ),
  };
}

function managedBlock(body: string): string {
  return `${START_MARKER}\n${body.trimEnd()}\n${END_MARKER}\n`;
}

function rcBlock(
  shell: SupportedShell,
  target: InstallTarget
): string | undefined {
  if (!target.rcPath) return undefined;
  if (shell === 'bash') {
    return managedBlock(
      `if [ -f ${shellQuote(target.completionPath)} ]; then\n  . ${shellQuote(target.completionPath)}\nfi`
    );
  }
  return managedBlock(
    `fpath=(${shellQuote(dirname(target.completionPath))} $fpath)\nautoload -Uz compinit\ncompinit`
  );
}

async function readOptionalFile(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (isErrnoError(error, 'ENOENT')) {
      return '';
    }
    throw error;
  }
}

function upsertManagedBlock(existing: string, block: string): string {
  const start = existing.indexOf(START_MARKER);
  const end = existing.indexOf(END_MARKER);
  if (start !== -1 && end !== -1 && end > start) {
    const before = existing.slice(0, start).trimEnd();
    const after = existing.slice(end + END_MARKER.length).trimStart();
    return [before, block.trimEnd(), after].filter(Boolean).join('\n\n') + '\n';
  }
  const prefix = existing.trimEnd();
  return prefix ? `${prefix}\n\n${block}` : block;
}

export function formatCompletionScript(
  shell: SupportedShell,
  rootCommand: Command
): string {
  return formatScript(shell, buildCompletionSpec(rootCommand));
}

function formatScript(shell: SupportedShell, spec: CompletionSpec): string {
  if (shell === 'bash') return formatBashCompletion(spec);
  if (shell === 'zsh') return formatZshCompletion(spec);
  return formatFishCompletion(spec);
}

function installedScript(script: string): string {
  return `${script.trimEnd()}\n`;
}

async function matchesInstalledScript(
  path: string,
  expected: string,
  metadata?: Stats
) {
  const stat = metadata ?? (await lstat(path));
  return (
    stat.isFile() &&
    stat.nlink === 1 &&
    stat.size === Buffer.byteLength(expected) &&
    (await readFile(path)).equals(Buffer.from(expected))
  );
}

export async function refreshInstalledCompletions(
  root: Command,
  command: string
): Promise<void> {
  let spec: CompletionSpec | undefined;
  for (const shell of SUPPORTED_SHELLS) {
    try {
      const { completionPath } = installTarget(shell);
      const stat = await lstat(completionPath);
      spec ??= buildCompletionSpec(root);
      const expected = installedScript(formatScript(shell, spec));
      if (!(await matchesInstalledScript(completionPath, expected, stat)))
        continue;

      const result = spawnSync(command, ['completion', 'generate', shell], {
        encoding: 'utf8',
        timeout: 10_000,
      });
      if (result.error || result.status !== 0) continue;

      // A successful invocation can still print usage instead of a script.
      const replacement = installedScript(result.stdout);
      const header = expected.slice(0, expected.indexOf('\n') + 1);
      if (!replacement.startsWith(header) || replacement === header) continue;
      if (replacement === expected) continue;

      await replaceCompletion(completionPath, expected, replacement, stat.mode);
    } catch {
      // Missing or inaccessible completions must not fail an already verified update.
    }
  }
}

async function replaceCompletion(
  path: string,
  expected: string,
  replacement: string,
  mode: number
): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, replacement, { flag: 'wx', mode: mode & 0o777 });
    // The user may have edited or removed the script while generation ran.
    if (await matchesInstalledScript(path, expected)) {
      await rename(temporary, path);
    }
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function installCompletion(
  shell: SupportedShell,
  script: string,
  options: InstallOptions = {}
): Promise<InstallResult> {
  const target = installTarget(shell);
  await mkdir(dirname(target.completionPath), { recursive: true });
  await writeFile(target.completionPath, installedScript(script), 'utf8');

  const block = options.updateRc === false ? undefined : rcBlock(shell, target);
  if (block && target.rcPath) {
    await mkdir(dirname(target.rcPath), { recursive: true });
    const existing = await readOptionalFile(target.rcPath);
    await writeFile(target.rcPath, upsertManagedBlock(existing, block), 'utf8');
    return {
      shell,
      completionPath: target.completionPath,
      rcPath: target.rcPath,
      rcUpdated: true,
      startupAction: 'updated',
    };
  }

  return {
    shell,
    completionPath: target.completionPath,
    rcPath: target.rcPath,
    rcUpdated: false,
    startupAction: target.rcPath ? 'skipped' : 'not-needed',
  };
}

export function formatInstallMessage(result: InstallResult): string {
  const startup: DisplayText =
    result.startupAction === 'updated'
      ? [span('updated '), span(result.rcPath ?? '', 'accent')]
      : result.startupAction === 'skipped'
        ? [span('left unchanged '), span('(--no-rc)', 'subtle')]
        : 'automatic';
  const next =
    result.startupAction === 'skipped'
      ? 'Add the completion script to your shell startup file, then open a new terminal.'
      : 'Open a new terminal, or reload your shell, to start using completion.';

  return renderDocumentText(
    document(
      section(
        text([[span('✓', 'success'), span(' Shell completion installed')]]),
        rows(
          [
            { label: 'Shell:', value: result.shell },
            {
              label: 'Script:',
              value: [span(result.completionPath, 'accent')],
            },
            { label: 'Startup:', value: startup },
            { label: 'Next:', value: next },
            {
              label: 'Docs:',
              value: [span('Shell completion', 'accent', COMPLETION_DOCS_URL)],
            },
          ],
          'Startup:'.length
        )
      )
    )
  );
}

export function formatCompletionHelpMessage(): string {
  return renderDocumentText(
    document(
      section(
        text([[span('Shell completion', 'accent')]]),
        rows(
          [
            { label: 'Install:', value: COMPLETION_GUIDANCE.install },
            {
              label: 'Install shell:',
              value: COMPLETION_GUIDANCE.installShell,
            },
            { label: 'Manual:', value: COMPLETION_GUIDANCE.manual },
            {
              label: 'Docs:',
              value: [
                span('Shell completion', 'accent', COMPLETION_GUIDANCE.docs),
              ],
            },
          ],
          'Install shell:'.length
        )
      )
    )
  );
}
