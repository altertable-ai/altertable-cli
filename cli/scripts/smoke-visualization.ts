import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { capture } from '@/../scripts/process.ts';

/** Draws a chart with the shipped CLI, which must embed the page template. */
export async function smokeVisualization(command: string[]): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'altertable-visualization-'));
  const mocks = join(directory, 'mocks.json');
  const spec = join(directory, 'spec.json');
  const output = join(directory, 'chart.html');
  try {
    await Bun.write(
      mocks,
      JSON.stringify([
        {
          method: 'POST',
          urlPattern: '/query',
          body: '{}\n["day","revenue"]\n["2026-11-01",1200]',
        },
      ])
    );
    await Bun.write(
      spec,
      JSON.stringify({
        type: 'chart',
        x: 'day',
        series: [{ id: 'revenue', label: 'Revenue', value: 'revenue' }],
      })
    );
    await capture(
      [
        ...command,
        'query',
        'SELECT 1',
        '--visualization',
        spec,
        '--output',
        output,
      ],
      {
        cwd: directory,
        env: {
          ...process.env,
          ALTERTABLE_CONFIG_HOME: join(directory, 'config'),
          ALTERTABLE_MOCK_HTTP_FILE: mocks,
          ALTERTABLE_LAKEHOUSE_USERNAME: 'testuser',
          ALTERTABLE_LAKEHOUSE_PASSWORD: 'testpass',
        },
      }
    );
    const html = await Bun.file(output).text();
    if (!html.startsWith('<!doctype html>') || !html.includes('2026-11-01')) {
      throw new Error(`${command.join(' ')} wrote an incomplete chart page.`);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
