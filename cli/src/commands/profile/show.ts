import {
  existingProfileName,
  profileNameOrActive,
} from '@/commands/profile/lib/profile.ts';
import {
  buildProfileInspectResultView,
  profileInspectToJson,
} from '@/commands/profile/lib/views.ts';
import { writeCommandOutput } from '@/lib/command-output.ts';
import { defineCommand } from '@/lib/command.ts';
import { inspectProfile } from '@/lib/profile/model.ts';
import { renderDocumentText } from '@/ui/renderers/terminal.ts';

export const profileShowCommand = defineCommand({
  metadata: {
    name: 'show',
    description: "Show a profile's stored identity, auth, and endpoints",
  },
  args: {
    name: {
      type: 'positional',
      description: 'Profile name (default: selected or active profile)',
      required: false,
    },
  },
  async run({ args, sink }) {
    const profile = inspectProfile(
      existingProfileName(profileNameOrActive(args.name))
    );
    await writeCommandOutput(
      {
        kind: 'normalized',
        data: profileInspectToJson(profile),
        humanText: renderDocumentText(
          buildProfileInspectResultView(profile, process.stdin.isTTY === true)
        ),
      },
      sink
    );
  },
});
