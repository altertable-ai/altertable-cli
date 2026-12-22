import { profileSwitchOption } from '@/commands/profile/lib/views.ts';
import { CliError, ConfigurationError } from '@/lib/errors.ts';
import type { ConfigureAuthPlane } from '@/lib/profile-status.ts';
import {
  ensureProfilesLayout,
  envConfigMode,
  getActiveProfileName,
  isFromEnvProfile,
  profileExists,
} from '@/lib/profile-store.ts';
import type { ProfileInspect } from '@/lib/profile/model.ts';
import { listProfiles } from '@/lib/profile/model.ts';
import { getCliContext } from '@/lib/runtime.ts';
import { defaultPrompts, type Prompts } from '@/ui/prompts.ts';

export function requireProfileName(name: string): string {
  const trimmed = name.trim();
  if (trimmed === '') throw new CliError('A profile name is required.');
  return trimmed;
}

/** A trimmed profile name, or undefined when it is missing or blank. */
export function optionalProfileName(
  name: string | undefined
): string | undefined {
  return name?.trim() || undefined;
}

export function existingProfileName(name: string): string {
  if (isFromEnvProfile(name) && envConfigMode()) return name;
  ensureProfilesLayout();
  if (!profileExists(name)) {
    throw new ConfigurationError(`Profile not found: ${name}`);
  }
  return name;
}

export function requireStoredProfileForExport(name: string): string {
  if (isFromEnvProfile(name)) {
    throw new CliError(
      'The active identity is configured through environment variables; there is no stored profile to export. Pass a profile name.'
    );
  }
  return existingProfileName(name);
}

/** The named profile, else the `--profile` override, else the active one. */
export function profileNameOrActive(name: string | undefined): string {
  return (
    optionalProfileName(name) ??
    getCliContext().profile ??
    getActiveProfileName()
  );
}

export function configuredVerificationPlanes(
  profile: ProfileInspect
): ConfigureAuthPlane[] {
  const planes: ConfigureAuthPlane[] = [];
  if (profile.auth.management !== 'none') planes.push('management');
  if (profile.auth.lakehouse !== 'none') planes.push('lakehouse');
  return planes;
}

export async function promptProfileSwitch(
  prompts: Prompts = defaultPrompts
): Promise<string> {
  const profiles = listProfiles();
  return prompts.readSelect(
    'Switch profile',
    profiles.map(profileSwitchOption),
    getActiveProfileName()
  );
}
