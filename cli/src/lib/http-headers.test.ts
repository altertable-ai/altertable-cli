import { describe, expect, test } from 'bun:test';

import { buildRequestHeaders } from '@/lib/http.ts';

describe('buildRequestHeaders', () => {
  test('omits Authorization without credentials', () => {
    const headers = buildRequestHeaders({
      method: 'POST',
      url: 'http://x/oauth/token',
      authorization: undefined,
      body: 'a=1',
      contentType: 'application/x-www-form-urlencoded',
    });
    expect(headers.Authorization).toBeUndefined();
    expect(headers['Content-Type']).toBe('application/x-www-form-urlencoded');
  });

  test('includes Authorization when present', () => {
    const headers = buildRequestHeaders({
      method: 'GET',
      url: 'http://x',
      authorization: 'Bearer t',
    });
    expect(headers.Authorization).toBe('Bearer t');
  });
});
