import { Database } from 'bun:sqlite';

import { isErrnoError, TimeoutError } from '@/lib/errors.ts';
import { sleep } from '@/lib/sleep.ts';

const POLL_INTERVAL_MS = 50;

/** Runs `run` while no other CLI process holds the lock at `path`. */
export async function withFileLock<T>(
  path: string,
  waitMs: number,
  run: () => Promise<T>
): Promise<T> {
  const deadline = Date.now() + waitMs;
  let lock = tryLock(path);
  while (lock === 'busy') {
    if (Date.now() >= deadline) throw lockTimeout(path);
    await sleep(POLL_INTERVAL_MS);
    lock = tryLock(path);
  }
  try {
    return await run();
  } finally {
    lock.release();
  }
}

/** Like `withFileLock`, but blocks the event loop. Not reentrant. */
export function withFileLockSync<T>(
  path: string,
  waitMs: number,
  run: () => T
): T {
  const lock = tryLock(path, waitMs);
  if (lock === 'busy') throw lockTimeout(path);
  try {
    return run();
  } finally {
    lock.release();
  }
}

type FileLock = { release(): void };

/**
 * An empty SQLite database serves as the lock: the operating system releases it
 * when a process dies, so a crash never leaves a stale lock behind. Where locks
 * are not supported, such as a read-only directory or some network drives, the
 * caller continues without one.
 */
function tryLock(path: string, waitMs = 0): FileLock | 'busy' {
  let database: Database | undefined;
  try {
    database = new Database(path, { create: true });
    database.run(`PRAGMA busy_timeout = ${waitMs}`);
    database.run('BEGIN EXCLUSIVE');
    const held = database;
    return { release: () => held.close() };
  } catch (error) {
    database?.close();
    return isErrnoError(error, 'SQLITE_BUSY') ? 'busy' : { release() {} };
  }
}

function lockTimeout(path: string): TimeoutError {
  return new TimeoutError(
    `Another altertable process is still updating the configuration (${path}). Try again when it finishes.`
  );
}
