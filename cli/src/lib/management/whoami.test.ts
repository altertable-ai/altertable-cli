import { describe, expect, test } from 'bun:test';

import { ParseError } from '@/lib/errors.ts';
import { parseWhoamiResponse } from '@/lib/management/whoami.ts';

const VALID_WHOAMI = {
  principal: {
    id: 'user-1',
    type: 'User' as const,
    name: 'Maya Okafor',
    email: 'maya.okafor@brightfold.io',
  },
  organization: {
    id: 'org-1',
    name: 'Brightfold',
    slug: 'brightfold',
  },
  authentication_scope: 'user',
  environment_slug: 'production',
};

describe('parseWhoamiResponse', () => {
  test('parses the required management identity shape', () => {
    expect(parseWhoamiResponse(JSON.stringify(VALID_WHOAMI))).toEqual(
      VALID_WHOAMI
    );
  });

  test('accepts an organization-scoped identity without an environment', () => {
    const whoami = { ...VALID_WHOAMI, environment_slug: null };

    expect(parseWhoamiResponse(JSON.stringify(whoami))).toEqual(whoami);
  });

  test('rejects invalid JSON and missing required fields', () => {
    expect(() => parseWhoamiResponse('not-json')).toThrow(ParseError);
    expect(() => parseWhoamiResponse('{}')).toThrow(
      'Management identity response has an invalid shape'
    );
    expect(() =>
      parseWhoamiResponse(
        JSON.stringify({
          ...VALID_WHOAMI,
          principal: { type: 'User', name: 'Maya Okafor' },
        })
      )
    ).toThrow('Management identity response has an invalid shape');
  });
});
