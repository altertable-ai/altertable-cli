import { describe, expect, test } from 'bun:test';

import { CliError } from '@/lib/errors.ts';
import { parseLakehouseTarget } from '@/lib/lakehouse/target.ts';

describe('parseLakehouseTarget', () => {
  test('parses and percent-decodes exactly three components', () => {
    expect(parseLakehouseTarget('my%2Ecatalog.public.users')).toEqual({
      catalog: 'my.catalog',
      schema: 'public',
      table: 'users',
    });
  });

  test('rejects shorthand, empty components, and malformed encoding', () => {
    expect(() => parseLakehouseTarget('public.users')).toThrow(CliError);
    expect(() => parseLakehouseTarget('catalog..users')).toThrow(CliError);
    expect(() => parseLakehouseTarget('catalog.public.%ZZ')).toThrow(
      'Invalid percent encoding'
    );
  });
});
