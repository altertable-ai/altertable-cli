import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildApiRequest } from '@/commands/api/lib/request.ts';
import { ParseError } from '@/lib/errors.ts';

let directory = '';

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'altertable-api-request-test-'));
});

afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

function inputFile(content: string): string {
  const path = join(directory, 'payload.json');
  writeFileSync(path, content);
  return path;
}

describe('endpoint', () => {
  test('adds a leading slash and rejects full URLs', () => {
    expect(buildApiRequest({ endpoint: '/whoami' }).endpoint).toBe('/whoami');
    expect(buildApiRequest({ endpoint: 'whoami' }).endpoint).toBe('/whoami');
    expect(() => buildApiRequest({ endpoint: ' ' })).toThrow(
      'Endpoint path is required'
    );
    expect(() =>
      buildApiRequest({ endpoint: 'https://example.com/whoami' })
    ).toThrow('full URL');
  });

  test('replaces {environment_id} with --env', () => {
    expect(
      buildApiRequest({
        endpoint: '/environments/{environment_id}/databases',
        env: 'production',
      }).endpoint
    ).toBe('/environments/production/databases');
  });
});

describe('fields', () => {
  test('make a JSON POST by default, and the last repeated key wins', () => {
    expect(
      buildApiRequest({
        endpoint: '/service_accounts',
        'raw-field': ['label=CI Bot', 'name=Old', 'name=a=b'],
      })
    ).toEqual({
      plane: 'management',
      method: 'POST',
      endpoint: '/service_accounts',
      body: '{"label":"CI Bot","name":"a=b"}',
      contentType: 'application/json',
    });
  });

  test('keep JSON types, and integers of any size', () => {
    const field = [
      'enabled=true',
      'description=null',
      'id=0009007199254740993',
      'negative=-0009007199254740993',
      'zero=-000',
      'label=text',
      `file=@${inputFile('content')}`,
    ];

    expect(buildApiRequest({ endpoint: '/records', field }).body).toBe(
      '{"enabled":true,"description":null,"id":9007199254740993,"negative":-9007199254740993,"zero":0,"label":"text","file":"content"}'
    );
    expect(
      buildApiRequest({
        endpoint: '/records',
        method: 'GET',
        field: [field[2]!],
      }).endpoint
    ).toBe('/records?id=9007199254740993');
  });

  test('fill the query string when the method takes no body', () => {
    for (const method of ['GET', 'DELETE']) {
      expect(
        buildApiRequest({
          method,
          endpoint: '/service_accounts?limit=10',
          'raw-field': ['label=CI Bot'],
        })
      ).toEqual({
        plane: 'management',
        method,
        endpoint: '/service_accounts?limit=10&label=CI+Bot',
      });
    }
  });

  test('need a key and a value', () => {
    for (const entry of ['label', '=value']) {
      expect(() =>
        buildApiRequest({ endpoint: '/records', 'raw-field': [entry] })
      ).toThrow('Expected key=value');
    }
  });
});

describe('--input', () => {
  test('sends the file unchanged and moves fields to the query string', () => {
    expect(
      buildApiRequest({
        endpoint: '/service_accounts',
        input: inputFile('{ "name": "from-file" }'),
        'raw-field': ['dry_run=true'],
      })
    ).toEqual({
      plane: 'management',
      method: 'POST',
      endpoint: '/service_accounts?dry_run=true',
      body: '{ "name": "from-file" }',
      contentType: 'application/json',
    });
  });

  test('rejects methods without a body, missing files, and invalid JSON', () => {
    const endpoint = '/service_accounts';
    expect(() =>
      buildApiRequest({ endpoint, method: 'GET', input: inputFile('{}') })
    ).toThrow('GET requests do not accept a body');
    expect(() =>
      buildApiRequest({ endpoint, input: join(directory, 'missing.json') })
    ).toThrow('File not found');
    expect(() =>
      buildApiRequest({ endpoint, input: inputFile('{not-json') })
    ).toThrow(ParseError);
  });
});
