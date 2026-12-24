import { randomBytes } from 'node:crypto';
import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

import { ConfigurationError, isErrnoError } from '@/lib/errors.ts';
import { withFileLockSync } from '@/lib/file-lock.ts';
import { configDir } from '@/lib/user-directories.ts';

export { configDir } from '@/lib/user-directories.ts';

function tempSiblingPath(filePath: string): string {
  return join(
    dirname(filePath),
    `.altertable-kv-${randomBytes(8).toString('hex')}`
  );
}

function configFileError(
  action: string,
  filePath: string,
  cause: unknown
): ConfigurationError {
  return new ConfigurationError(
    `Unable to ${action} configuration file: ${filePath}`,
    { cause }
  );
}

function readConfigFileIfPresent(filePath: string): string | undefined {
  try {
    return readFileSync(filePath, 'utf8');
  } catch (error) {
    if (isErrnoError(error, 'ENOENT')) {
      return undefined;
    }
    throw configFileError('read', filePath, error);
  }
}

export function writeConfigFileAtomically(
  filePath: string,
  content: string,
  action: string
): void {
  const temporaryPath = tempSiblingPath(filePath);
  let failure: unknown;
  try {
    writeFileSync(temporaryPath, content, { mode: 0o600 });
    renameSync(temporaryPath, filePath);
  } catch (error) {
    failure = error;
  }
  try {
    rmSync(temporaryPath, { force: true });
  } catch (error) {
    failure ??= error;
  }
  if (failure !== undefined) {
    throw configFileError(action, filePath, failure);
  }
}

export function configFile(): string {
  return join(configDir(), 'config');
}

export function credentialsFile(): string {
  return join(configDir(), 'credentials');
}

/** Every key in the file. The first line wins when a key repeats. */
export function kvRead(filePath: string): Map<string, string> {
  const entries = new Map<string, string>();
  for (const line of readConfigFileIfPresent(filePath)?.split('\n') ?? []) {
    const separatorIndex = line.indexOf('=');
    if (line.startsWith('#') || separatorIndex === -1) continue;
    const key = lineKey(line);
    if (!entries.has(key)) {
      entries.set(key, line.slice(separatorIndex + 1).trim());
    }
  }
  return entries;
}

export function kvGet(filePath: string, key: string): string {
  return kvRead(filePath).get(key) ?? '';
}

export function kvSet(filePath: string, key: string, value: string): void {
  ensureConfigDirectory(filePath);
  withConfigFileLock(filePath, () => writeEntry(filePath, key, value));
}

/** The stored value when it is valid, else `value` after saving it. */
export function kvInitialize(
  filePath: string,
  key: string,
  value: string,
  isValid: (stored: string) => boolean
): string {
  ensureConfigDirectory(filePath);
  return withConfigFileLock(filePath, () => {
    const stored = kvGet(filePath, key);
    if (isValid(stored)) return stored;
    writeEntry(filePath, key, value);
    return value;
  });
}

function writeEntry(filePath: string, key: string, value: string): void {
  assertSingleLine(key, value);
  const content = readConfigFileIfPresent(filePath)?.trimEnd();
  const lines = content ? content.split('\n') : [];
  const entry = `${key}=${value}`;
  const updated = lines.some(line => lineKey(line) === key)
    ? lines.map(line => (lineKey(line) === key ? entry : line))
    : [...lines, entry];
  writeConfigFileAtomically(filePath, `${updated.join('\n')}\n`, 'write');
}

/** Rejects a value that the line-based file format cannot hold. */
export function assertSingleLine(name: string, value: string): void {
  if (value.includes('\n')) {
    throw new ConfigurationError(
      `Unable to save ${name}: the value contains a line break.`
    );
  }
}

function ensureConfigDirectory(filePath: string): void {
  try {
    mkdirSync(dirname(filePath), { recursive: true });
  } catch (error) {
    throw configFileError('write', filePath, error);
  }
}

const LOCK_WAIT_MS = 10_000;

/** Every change rewrites the whole file, so parallel commands must take turns. */
function withConfigFileLock<T>(filePath: string, update: () => T): T {
  return withFileLockSync(`${filePath}.lock`, LOCK_WAIT_MS, update);
}

export function kvUnset(filePath: string, key: string): void {
  if (!kvRead(filePath).has(key)) return;
  withConfigFileLock(filePath, () => {
    const content = readConfigFileIfPresent(filePath) ?? '';
    const output = content
      .split('\n')
      .filter(line => lineKey(line) !== key)
      .join('\n');
    if (output !== content) {
      writeConfigFileAtomically(filePath, output, 'update');
    }
  });
}

function lineKey(line: string): string {
  return line.split('=', 1)[0]?.trim() ?? '';
}
