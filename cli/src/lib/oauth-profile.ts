import { join } from 'node:path';

import { resolveOAuthBase } from '@/lib/config.ts';
import { ConfigurationError, HttpError } from '@/lib/errors.ts';
import { withFileLock } from '@/lib/file-lock.ts';
import { refreshAccessToken, type TokenResponse } from '@/lib/oauth-flow.ts';
import { configGet, configSet, profileDir } from '@/lib/profile-store.ts';
import { secretDelete, secretGet, secretSet } from '@/lib/secrets.ts';
import { singleFlight } from '@/lib/single-flight.ts';

const ACCESS_TOKEN_ACCOUNT = 'oauth/access-token';
const REFRESH_TOKEN_ACCOUNT = 'oauth/refresh-token';
const OAUTH_EXPIRY_KEY = 'oauth_expiry';
const REFRESH_SKEW_MS = 60_000;

export function storeOAuthTokens(
  oauthResponse: TokenResponse,
  profileName: string
): void {
  // The server already retired the old refresh token, so save the new one first.
  // The expiry goes last: until it changes, an interrupted save is refreshed again.
  if (oauthResponse.refresh_token) {
    secretSet(REFRESH_TOKEN_ACCOUNT, oauthResponse.refresh_token, profileName);
  }
  secretSet(ACCESS_TOKEN_ACCOUNT, oauthResponse.access_token, profileName);
  const expiresInMs = (oauthResponse.expires_in ?? 0) * 1000;
  configSet(OAUTH_EXPIRY_KEY, String(Date.now() + expiresInMs), profileName);
}

export function clearOAuthTokens(profileName: string): void {
  secretDelete(ACCESS_TOKEN_ACCOUNT, profileName);
  secretDelete(REFRESH_TOKEN_ACCOUNT, profileName);
  configSet(OAUTH_EXPIRY_KEY, '', profileName);
}

// Longer than the default timeouts of the refresh request that may hold the lock.
const REFRESH_LOCK_WAIT_MS = 120_000;

/**
 * Refreshes an expiring OAuth session. Refresh tokens rotate, so concurrent
 * requests, here or in another CLI process, must share one refresh instead of
 * invalidating each other's token.
 */
export const ensureFreshAccessToken = singleFlight(
  async (profileName: string) => {
    if (!isRefreshDue(profileName)) return;
    await withFileLock(
      join(profileDir(profileName), 'oauth.lock'),
      REFRESH_LOCK_WAIT_MS,
      () => refreshExpiringToken(profileName)
    );
  },
  profileName => profileName
);

function isRefreshDue(profileName: string): boolean {
  // No expiry means the profile is not logged in via OAuth.
  const expiry = Number.parseInt(configGet(OAUTH_EXPIRY_KEY, profileName), 10);
  return !Number.isNaN(expiry) && Date.now() >= expiry - REFRESH_SKEW_MS;
}

async function refreshExpiringToken(profileName: string): Promise<void> {
  if (!isRefreshDue(profileName)) {
    return; // another process refreshed it while this one waited for the lock
  }
  const refreshToken = secretGet(REFRESH_TOKEN_ACCOUNT, profileName);
  if (!refreshToken) {
    return; // nothing to refresh with; the expired token will 401
  }
  // A login or logout that finished during the request owns the session now.
  const wasReplaced = () =>
    secretGet(REFRESH_TOKEN_ACCOUNT, profileName) !== refreshToken;
  let oauthResponse: TokenResponse;
  try {
    oauthResponse = await refreshAccessToken(
      refreshToken,
      resolveOAuthBase(profileName)
    );
  } catch (error) {
    // Only a rejected grant means the session is gone: the token endpoint returns
    // 400 (invalid_grant — expired/revoked refresh token, RFC 6749 §5.2) or 401
    // (invalid_client). Anything else — 403 (gateway/WAF block or suspended
    // account), 404 (wrong control-plane URL), 429 (rate limited), 5xx,
    // network/timeout — keeps the tokens and surfaces as-is so we don't wipe a
    // valid session and print a misleading "expired" message.
    if (
      error instanceof HttpError &&
      (error.status === 400 || error.status === 401)
    ) {
      if (wasReplaced()) return;
      clearOAuthTokens(profileName);
      throw new ConfigurationError(
        "Your login session expired or was revoked. Run 'altertable login' to sign in again."
      );
    }
    throw error;
  }
  if (wasReplaced()) return;
  storeOAuthTokens(oauthResponse, profileName);
}
