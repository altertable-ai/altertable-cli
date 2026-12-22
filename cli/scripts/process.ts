import { join } from 'node:path';

type SpawnOptions = {
  cwd: string;
  env?: Record<string, string | undefined>;
};

export const repositoryRoot = join(import.meta.dir, '../..');

/** Runs a command with inherited output and rejects when it fails. */
export async function run(
  command: string[],
  options: SpawnOptions = { cwd: repositoryRoot }
): Promise<void> {
  const child = Bun.spawn(command, {
    ...options,
    stdout: 'inherit',
    stderr: 'inherit',
  });
  const exitCode = await child.exited;
  if (exitCode !== 0) {
    throw new Error(`Command failed (${exitCode}): ${command.join(' ')}`);
  }
}

/** Runs a command and returns its stdout. A failure reports both streams. */
export async function capture(
  command: string[],
  options: SpawnOptions = { cwd: repositoryRoot }
): Promise<string> {
  const child = Bun.spawn(command, {
    ...options,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (exitCode !== 0) {
    throw new Error(
      `Command failed (${exitCode}): ${command.join(' ')}\n${stderr}\n${stdout}`
    );
  }
  return stdout;
}
