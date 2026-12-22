import { describe, expect, test } from 'bun:test';

import { queryDataType, sqlDataType } from '@/lib/query-column-types.ts';

const UUID = '019ee8e4-1d79-77d9-8693-1f67732b184d';

test('sqlDataType maps SQL types to terminal data types', () => {
  expect(sqlDataType('UUID')).toBe('uuid');
  expect(sqlDataType('BOOLEAN')).toBe('boolean');
  expect(sqlDataType('BIGINT')).toBe('number');
  expect(sqlDataType('DECIMAL(10,2)')).toBe('number');
  expect(sqlDataType('TIMESTAMP(3)')).toBe('timestamp');
  expect(sqlDataType('INTERVAL')).toBe('string');
  expect(sqlDataType('JSON')).toBe('string');
  expect(sqlDataType('VARCHAR')).toBe('string');
});

describe('queryDataType', () => {
  test('reads strings by their declared SQL type', () => {
    expect(queryDataType('123', 'VARCHAR')).toBe('string');
    expect(queryDataType('true', 'VARCHAR')).toBe('string');
    expect(queryDataType(UUID, 'VARCHAR')).toBe('string');
    expect(queryDataType('123', 'BIGINT')).toBe('number');
  });

  test('reads other values by their own type', () => {
    expect(queryDataType(285, 'VARCHAR')).toBe('number');
    expect(queryDataType(null, 'BIGINT')).toBe('null');
  });

  test('classifies untyped strings by their exact shape', () => {
    expect(queryDataType(UUID)).toBe('uuid');
    expect(queryDataType('2026-06-21T06:35:24.409Z')).toBe('timestamp');
    expect(queryDataType('mcp_tool_call')).toBe('string');
  });
});
