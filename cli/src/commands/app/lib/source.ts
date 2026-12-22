import { readFile } from 'node:fs/promises';

import { CliError } from '@/lib/errors.ts';

/** Reads the React source of a single-file data app. */
export async function readAppSource(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch (cause) {
    throw new CliError(`Could not read source: ${path}`, { cause });
  }
}
