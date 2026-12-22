import { readEnv } from '@/lib/env.ts';
import { ConfigurationError } from '@/lib/errors.ts';
import { isRecord } from '@/lib/object.ts';
import { isFromEnvProfile, configGet } from '@/lib/profile-store.ts';

/** Checks the scope an app declares against what the profile says about itself. */
export function assertAppScope(
  scope: unknown,
  profile: string,
  source = 'app.ts'
): void {
  const organizations = [
    configGet('organization_slug', profile).trim(),
    configGet('organization_name', profile).trim(),
  ];
  const environment = isFromEnvProfile(profile)
    ? readEnv('ALTERTABLE_ENV')
    : configGet('api_key_env', profile).trim();
  if (
    !isRecord(scope) ||
    !isFilled(scope.organization) ||
    !isFilled(scope.environment) ||
    // Environment-only credentials do not name their organization.
    (organizations[0] && !organizations.includes(scope.organization)) ||
    (environment && scope.environment !== environment)
  ) {
    throw new ConfigurationError(
      `${source} scope does not match the selected profile. Select the matching profile or update the app scope before querying.`
    );
  }
}

function isFilled(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}
