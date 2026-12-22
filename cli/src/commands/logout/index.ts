import { existsSync, rmSync } from 'node:fs';

import { writeCommandOutput } from '@/lib/command-output.ts';
import { defineCommand } from '@/lib/command.ts';
import { configFile, credentialsFile } from '@/lib/config-files.ts';
import { ConfigurationError } from '@/lib/errors.ts';
import { pluralizeLabel } from '@/lib/pluralize.ts';
import {
  assertNoEnvConfigMode,
  ensureProfileExists,
  listProfileNames,
  profilesDir,
  resolveWorkingProfile,
  setActiveProfile,
} from '@/lib/profile-store.ts';
import { deleteProfile } from '@/lib/profile/model.ts';
import { getCliContext, type OutputSink } from '@/lib/runtime.ts';
import { SECRET_KEYS, secretDelete } from '@/lib/secrets.ts';
import { span } from '@/ui/document.ts';
import { renderDisplayText } from '@/ui/terminal/styles.ts';

export const logoutCommand = defineCommand({
  metadata: {
    name: 'logout',
    commandGroup: 'platform',
    description: 'Remove stored credentials and settings for all profiles.',
    examples: ['altertable logout', 'altertable logout --except-current'],
  },
  args: {
    'except-current': {
      type: 'boolean',
      description: 'Keep the current profile and remove every other profile',
    },
  },
  async run({ args, sink }) {
    assertNoEnvConfigMode();
    if (args['except-current']) await clearOtherProfiles(sink);
    else await clearEverything(sink);
  },
});

async function clearOtherProfiles(sink: OutputSink): Promise<void> {
  const keptProfile = resolveWorkingProfile(getCliContext().profile);
  // A stale active profile resolves to a default that may not exist yet.
  ensureProfileExists(keptProfile);
  setActiveProfile(keptProfile);
  const removed = listProfileNames().filter(name => name !== keptProfile);
  for (const name of removed) deleteProfile(name);

  await writeCleared(
    keptProfile,
    removed,
    removed.length === 0
      ? `No other profiles to clear; kept "${keptProfile}".`
      : `Cleared ${pluralizeLabel(removed.length, 'profile')}; kept "${keptProfile}".`,
    sink
  );
}

async function clearEverything(sink: OutputSink): Promise<void> {
  const removed = existsSync(profilesDir()) ? listProfileNames() : [];
  for (const name of removed) {
    for (const key of SECRET_KEYS) secretDelete(key, name);
  }
  removePath(configFile(), 'configuration file');
  removePath(credentialsFile(), 'configuration file');
  removePath(profilesDir(), 'profiles directory');

  await writeCleared(
    null,
    removed,
    'Cleared all altertable configuration.',
    sink
  );
}

function removePath(path: string, label: string): void {
  try {
    rmSync(path, { recursive: path === profilesDir(), force: true });
  } catch (error) {
    throw new ConfigurationError(`Unable to remove ${label}: ${path}`, {
      cause: error,
    });
  }
}

function writeCleared(
  keptProfile: string | null,
  removedProfiles: string[],
  summary: string,
  sink: OutputSink
): Promise<void> {
  return writeCommandOutput(
    {
      kind: 'normalized',
      data: {
        cleared: true,
        kept_profile: keptProfile,
        removed_profiles: removedProfiles,
      },
      humanText: renderDisplayText([span(summary, 'subtle')]),
    },
    sink
  );
}
