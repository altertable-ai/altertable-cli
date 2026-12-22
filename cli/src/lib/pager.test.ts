import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { buildPagerEnv, shouldUsePager } from '@/lib/pager.ts';

describe('buildPagerEnv', () => {
  test('defaults less to UTF-8 so box drawing characters render correctly', () => {
    expect(buildPagerEnv({ PATH: '/bin' })).toMatchObject({
      LESS: 'FRX',
      LESSCHARSET: 'utf-8',
      PATH: '/bin',
    });
  });

  test('preserves explicit LESSCHARSET overrides', () => {
    expect(buildPagerEnv({ LESSCHARSET: 'latin1' }).LESSCHARSET).toBe('latin1');
  });
});

describe('shouldUsePager', () => {
  const { isTTY, rows, columns } = process.stdout;

  function setStdout(properties: Record<string, unknown>): void {
    for (const [name, value] of Object.entries(properties)) {
      Object.defineProperty(process.stdout, name, {
        value,
        configurable: true,
      });
    }
  }

  beforeEach(() => setStdout({ isTTY: true, rows: 3, columns: 10 }));
  afterEach(() => setStdout({ isTTY, rows, columns }));

  test('auto pages only text larger than the terminal', () => {
    expect(shouldUsePager('line1\nline2', 'auto')).toBe(false);
    expect(shouldUsePager('line1\nline2\nline3\nline4', 'auto')).toBe(true);
    expect(shouldUsePager('short\nthis line is too wide', 'auto')).toBe(true);
  });

  test('always and never ignore the size', () => {
    expect(shouldUsePager('short', 'always')).toBe(true);
    expect(shouldUsePager('1\n2\n3\n4\n5', 'never')).toBe(false);
  });

  test('never pages piped output', () => {
    setStdout({ isTTY: false });
    expect(shouldUsePager('1\n2\n3\n4\n5', 'always')).toBe(false);
  });
});
