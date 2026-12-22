import { buildProfileListView } from '@/commands/profile/lib/views.ts';
import { writeCommandOutput } from '@/lib/command-output.ts';
import { defineCommand } from '@/lib/command.ts';
import { listProfiles } from '@/lib/profile/model.ts';
import { renderDocumentText } from '@/ui/renderers/terminal.ts';

export const profileListCommand = defineCommand({
  metadata: { name: 'list', description: 'List configured profiles' },
  async run({ sink }) {
    const profiles = listProfiles();
    await writeCommandOutput(
      {
        kind: 'normalized',
        data: { profiles },
        humanText: renderDocumentText(buildProfileListView(profiles)),
      },
      sink
    );
  },
});
