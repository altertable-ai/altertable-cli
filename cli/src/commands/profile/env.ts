import {
  profileNameOrActive,
  requireStoredProfileForExport,
} from '@/commands/profile/lib/profile.ts';
import { writeCommandOutput } from '@/lib/command-output.ts';
import { defineCommand } from '@/lib/command.ts';

export const profileEnvCommand = defineCommand({
  metadata: { name: 'env', description: 'Print shell exports for a profile' },
  args: {
    name: {
      type: 'positional',
      description: 'Profile name (default: active profile)',
      required: false,
    },
  },
  async run({ args, sink }) {
    const profileName = requireStoredProfileForExport(
      profileNameOrActive(args.name)
    );
    await writeCommandOutput(
      {
        kind: 'normalized',
        data: {
          profile: profileName,
          env: { ALTERTABLE_PROFILE: profileName },
        },
        humanText: `export ALTERTABLE_PROFILE=${JSON.stringify(profileName)}`,
      },
      sink
    );
  },
});
