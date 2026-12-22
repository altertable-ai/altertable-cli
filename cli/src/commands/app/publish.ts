import { sendDataAppRequest } from '@/commands/app/lib/remote.ts';
import { readAppSource } from '@/commands/app/lib/source.ts';
import { nonEmptyString } from '@/lib/args.ts';
import { requireManagementPlane } from '@/lib/auth.ts';
import { writeCommandOutput } from '@/lib/command-output.ts';
import { defineCommand } from '@/lib/command.ts';

export const appPublishCommand = defineCommand({
  metadata: {
    name: 'publish',
    description: 'Create a data app from source.',
    examples: [
      "altertable app publish --title 'Revenue explorer' --file index.tsx",
    ],
  },
  args: {
    title: {
      type: 'string',
      description: 'Title of the data app.',
      required: true,
    },
    file: {
      type: 'string',
      description:
        'Path to the single-file React source (index.tsx). Queries are declared in the file via defineDataApp.',
      required: true,
      completion: 'file',
    },
    description: {
      type: 'string',
      description: 'Optional description of the data app.',
    },
  },
  async run({ args, execution, sink }) {
    const env = requireManagementPlane(execution.profile, {
      requirement: 'Publishing a data app requires the management API',
    });
    const dataApp = await sendDataAppRequest(env, 'POST', '', execution, {
      title: args.title,
      index_tsx: await readAppSource(args.file),
      description: nonEmptyString(args.description),
    });
    await writeCommandOutput(
      {
        kind: 'normalized',
        data: { slug: dataApp.slug, url: dataApp.url },
        humanText: `Published ${dataApp.title ?? args.title} (${dataApp.slug ?? ''}).\n${dataApp.url ?? ''}`,
      },
      sink
    );
  },
});
