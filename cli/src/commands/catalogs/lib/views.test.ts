import { describe, expect, test } from 'bun:test';

import {
  formatCatalogsSummary,
  formatCatalogsTable,
} from '@/commands/catalogs/lib/views.ts';
import type { CatalogRow } from '@/lib/management/catalogs.ts';

const sampleRows: CatalogRow[] = [
  {
    type: 'database',
    name: 'ClickBench',
    slug: 'ALT-1',
    engine: 'altertable',
    catalog: 'clickbench',
  },
  {
    type: 'connection',
    name: 'App replica',
    slug: 'EXT-12',
    engine: 'postgres',
    catalog: 'app_replica',
  },
];

describe('formatCatalogsTable', () => {
  test('shows full type labels and groups databases before connections', () => {
    const output = formatCatalogsTable(sampleRows);
    expect(output).toContain('SLUG');
    expect(output).toContain('ClickBench');
    expect(output).toContain('database');
    expect(output).toContain('connection');
    expect(output.indexOf('ClickBench')).toBeLessThan(
      output.indexOf('App replica')
    );

    const lines = output.split('\n');
    const blankLineIndex = lines.findIndex(line => line.trim() === '');
    expect(blankLineIndex).toBeGreaterThan(0);
    expect(lines[blankLineIndex - 1]).toContain('ClickBench');
    expect(lines[blankLineIndex + 1]).toContain('App replica');
  });
});

describe('formatCatalogsSummary', () => {
  test('summarizes database and connection counts', () => {
    expect(formatCatalogsSummary(sampleRows)).toBe(
      '2 catalogs · 1 database · 1 connection'
    );
    expect(formatCatalogsSummary(sampleRows.slice(0, 1))).toBe(
      '1 catalog · 1 database'
    );
  });
});
