import { spawnSync } from 'node:child_process';

import { queryDefaultPager, type PagerMode } from '@/lib/config.ts';
import { copyProcessEnv } from '@/lib/env.ts';
import type { OutputSink } from '@/lib/runtime.ts';
import { getVisibleTextWidth } from '@/ui/terminal/styles.ts';

export async function writePagedOutput(
  text: string,
  sink: OutputSink,
  mode: PagerMode = queryDefaultPager()
): Promise<void> {
  if (!shouldUsePager(text, mode)) {
    sink.writeHuman(text);
    return;
  }
  const result = spawnSync('less', ['-SR'], {
    input: text,
    stdio: ['pipe', 'inherit', 'inherit'],
    env: buildPagerEnv(copyProcessEnv()),
  });
  if (result.error) {
    sink.writeHuman(text);
  }
}

export function shouldUsePager(text: string, mode: PagerMode): boolean {
  if (mode === 'never' || !process.stdout.isTTY) return false;
  if (mode === 'always') return true;
  // Some terminals report no size, or a size of zero.
  const rows = process.stdout.rows || 24;
  const columns = process.stdout.columns || 80;
  const lines = text.split('\n');
  return (
    lines.length > rows ||
    lines.some(line => getVisibleTextWidth(line) > columns)
  );
}

export function buildPagerEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...env, LESS: 'FRX', LESSCHARSET: env.LESSCHARSET ?? 'utf-8' };
}
