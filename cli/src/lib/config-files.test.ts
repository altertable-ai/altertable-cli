import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { kvRead } from '@/lib/config-files.ts';

const PROCESSES = 4;
let testHome = '';

beforeEach(() => {
  testHome = mkdtempSync(join(tmpdir(), 'altertable-config-files-test-'));
});

afterEach(() => {
  rmSync(testHome, { recursive: true, force: true });
});

/** Runs the script in several processes; `worker` holds each one's number. */
function runInParallel(script: string): Promise<string[]> {
  return Promise.all(
    Array.from({ length: PROCESSES }, async (_, worker) => {
      const child = Bun.spawn(
        [process.execPath, '-e', `const worker = ${worker};\n${script}`],
        {
          cwd: resolve(import.meta.dir, '../..'),
          env: { ...process.env, ALTERTABLE_CONFIG_HOME: testHome },
          stdout: 'pipe',
          stderr: 'inherit',
        }
      );
      const output = await new Response(child.stdout).text();
      expect(await child.exited).toBe(0);
      return output.trim();
    })
  );
}

describe('configuration files shared by several processes', () => {
  test('keep every change', async () => {
    const changes = 50;
    await runInParallel(`
      import { configFile, kvSet } from '@/lib/config-files.ts';
      for (let index = 0; index < ${changes}; index++) {
        kvSet(configFile(), worker + '_' + index, 'saved');
      }
    `);

    expect(kvRead(join(testHome, 'config')).size).toBe(PROCESSES * changes);
  });

  test('give a new profile one ID', async () => {
    const ids = await runInParallel(`
      import { ensureProfileId } from '@/lib/profile-store.ts';
      const names = Array.from({ length: 20 }, (_, index) => 'team' + index);
      console.log(names.map(ensureProfileId).join());
    `);

    expect(new Set(ids).size).toBe(1);
  });
});
