import {
  configuredVerificationPlanes,
  existingProfileName,
  profileNameOrActive,
} from '@/commands/profile/lib/profile.ts';
import {
  buildProfileStatusView,
  profileStatusToJson,
} from '@/commands/profile/lib/views.ts';
import { writeCommandOutput } from '@/lib/command-output.ts';
import { defineCommand } from '@/lib/command.ts';
import { EXIT_GENERIC, EXIT_SUCCESS } from '@/lib/errors.ts';
import { configureVerify } from '@/lib/profile-status.ts';
import { inspectProfile } from '@/lib/profile/model.ts';
import { renderDocumentText } from '@/ui/renderers/terminal.ts';

export const profileStatusCommand = defineCommand({
  metadata: {
    name: 'status',
    description: 'Verify stored credentials and show the profile',
  },
  args: {
    name: {
      type: 'positional',
      description: 'Profile name (default: selected or active profile)',
      required: false,
    },
  },
  async run({ args, execution, sink }) {
    const profileName = existingProfileName(profileNameOrActive(args.name));
    const profile = inspectProfile(profileName);
    const verification = await configureVerify(
      configuredVerificationPlanes(profile),
      {
        ...execution,
        profile: profileName,
      }
    );
    const result = { profile, verification };
    await writeCommandOutput(
      {
        kind: 'normalized',
        data: profileStatusToJson(result),
        humanText: renderDocumentText(buildProfileStatusView(result)),
      },
      sink
    );
    const healthy =
      verification.configured.length > 0 &&
      verification.configured.every(plane => verification.verified[plane]);
    return { exitCode: healthy ? EXIT_SUCCESS : EXIT_GENERIC };
  },
});
