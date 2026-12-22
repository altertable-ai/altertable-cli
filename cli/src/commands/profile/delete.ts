import { requireProfileName } from '@/commands/profile/lib/profile.ts';
import { writeCommandOutput } from '@/lib/command-output.ts';
import { defineCommand } from '@/lib/command.ts';
import { CliError } from '@/lib/errors.ts';
import { assertNoEnvConfigMode } from '@/lib/profile-store.ts';
import { deleteProfile } from '@/lib/profile/model.ts';

export const profileDeleteCommand = defineCommand({
  metadata: { name: 'delete', description: 'Delete a profile' },
  args: {
    name: { type: 'positional', description: 'Profile name', required: true },
    yes: { type: 'boolean', description: 'Confirm deletion' },
  },
  async run({ args, sink }) {
    if (!args.yes) throw new CliError('Pass --yes to delete a profile.');
    const profileName = requireProfileName(args.name);
    assertNoEnvConfigMode();
    deleteProfile(profileName);
    await writeCommandOutput(
      {
        kind: 'ack',
        data: { deleted: profileName },
        metadataMessage: `Deleted profile ${profileName}.`,
      },
      sink
    );
  },
});
