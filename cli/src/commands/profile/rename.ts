import { requireProfileName } from '@/commands/profile/lib/profile.ts';
import { writeCommandOutput } from '@/lib/command-output.ts';
import { defineCommand } from '@/lib/command.ts';
import { assertNoEnvConfigMode } from '@/lib/profile-store.ts';
import { renameProfile } from '@/lib/profile/model.ts';

export const profileRenameCommand = defineCommand({
  metadata: { name: 'rename', description: 'Rename a profile', hidden: true },
  args: {
    from: {
      type: 'positional',
      description: 'Current profile name',
      required: true,
    },
    to: { type: 'positional', description: 'New profile name', required: true },
  },
  async run({ args, sink }) {
    const from = requireProfileName(args.from);
    const to = requireProfileName(args.to);
    assertNoEnvConfigMode();
    renameProfile(from, to);
    await writeCommandOutput(
      {
        kind: 'ack',
        data: { renamed: true, from, to },
        metadataMessage: `Renamed profile ${from} to ${to}.`,
      },
      sink
    );
  },
});
