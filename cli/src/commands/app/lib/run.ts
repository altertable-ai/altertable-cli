import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { defineArguments } from '@/lib/command.ts';
import { copyProcessEnv, readEnv } from '@/lib/env.ts';
import { CliError, ConfigurationError, EXIT_GENERIC } from '@/lib/errors.ts';
import { isRecord } from '@/lib/object.ts';

export const appDirectoryArgs = defineArguments({
  dir: {
    type: 'string',
    description: 'App directory (default: current directory).',
  },
});

export function appDirectory(dir: string | undefined): string {
  if (dir === '') throw new CliError('--dir requires a directory path.');
  return resolve(dir ?? '.');
}

export function assertAppOutputMode(json: boolean, agent: boolean): void {
  if (json || agent) {
    throw new CliError(
      'App scripts stream their own output and cannot use --json or --agent.'
    );
  }
}

type AppScript = 'typecheck' | 'lint' | 'format:check' | 'dev' | 'build';

export function requireAppScripts(
  directory: string,
  required: readonly AppScript[]
): void {
  let packageJson: unknown;
  try {
    packageJson = JSON.parse(
      readFileSync(join(directory, 'package.json'), 'utf8')
    );
  } catch {
    throw new ConfigurationError(
      `Cannot read a valid package.json in ${directory}.`
    );
  }
  const scripts = isRecord(packageJson) && packageJson.scripts;
  if (!isRecord(scripts)) {
    throw new ConfigurationError(
      `Data app in ${directory} needs scripts in package.json.`
    );
  }
  const missing = required.find(script => typeof scripts[script] !== 'string');
  if (missing !== undefined) {
    throw new ConfigurationError(
      `Data app in ${directory} needs a "${missing}" script in package.json.`
    );
  }
}

type AppCommand = 'install' | 'install-frozen' | AppScript;

/** Runs commands in order and returns the CLI exit code, stopping at a failure. */
export async function runAppCommands(
  directory: string,
  commands: readonly AppCommand[],
  environment?: Record<string, string>
): Promise<number> {
  for (const command of commands) {
    const exitCode = await runAppCommand(command, directory, environment);
    if (exitCode !== 0) return EXIT_GENERIC;
  }
  return 0;
}

async function runAppCommand(
  command: AppCommand,
  directory: string,
  environment?: Record<string, string>
): Promise<number> {
  const child = Bun.spawn([bunExecutable(), ...bunArguments(command)], {
    cwd: directory,
    env: appEnvironment(environment),
    stdin: 'inherit',
    stdout: 'inherit',
    stderr: 'inherit',
  });
  function interrupt(): void {
    child.kill('SIGINT');
  }
  function terminate(): void {
    child.kill('SIGTERM');
  }
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
  try {
    return await child.exited;
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
  }
}

function bunArguments(command: AppCommand): string[] {
  if (command === 'install') return ['install'];
  if (command === 'install-frozen') return ['install', '--frozen-lockfile'];
  return ['run', command];
}

/**
 * The Bun that runs app code. The npm package already runs on one. Standalone
 * executables need an installed Bun, because AOT builds leave out Bun's commands.
 */
export function bunExecutable(): string {
  if (!Bun.isStandaloneExecutable) return process.execPath;
  const bun = Bun.which('bun', { PATH: readEnv('PATH') });
  if (!bun) {
    throw new ConfigurationError('Data app commands need Bun on PATH.', {
      details: 'Install it from https://bun.sh, then run the command again.',
    });
  }
  return bun;
}

/** Runs Bun in an app directory and collects its output. */
export async function captureBun(
  arguments_: readonly string[],
  directory: string,
  input = ''
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const child = Bun.spawn([bunExecutable(), ...arguments_], {
    cwd: directory,
    env: appEnvironment(),
    stdin: new Blob([input]),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, exitCode };
}

/** App code sees no Altertable setting or credential except those passed here. */
export function appEnvironment(
  environment: Record<string, string> = {}
): NodeJS.ProcessEnv {
  const inherited = Object.entries(copyProcessEnv()).filter(
    ([key]) => !key.startsWith('ALTERTABLE_')
  );
  return { ...Object.fromEntries(inherited), ...environment };
}
