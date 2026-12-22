import {
  dataAppSlug,
  sendDataAppRequest,
  type DataAppPayload,
} from '@/commands/app/lib/remote.ts';
import { readAppSource } from '@/commands/app/lib/source.ts';
import { nonEmptyString } from '@/lib/args.ts';
import { requireManagementPlane } from '@/lib/auth.ts';
import { writeCommandOutput } from '@/lib/command-output.ts';
import { defineCommand } from '@/lib/command.ts';
import { CliError } from '@/lib/errors.ts';

export const appUpdateCommand = defineCommand({
  metadata: {
    name: 'update',
    description:
      'Update a data app from source. Omitted fields are left unchanged.',
    examples: [
      'altertable app update APP-1 --file index.tsx',
      "altertable app update APP-1 --title 'Revenue explorer' --file index.tsx",
    ],
  },
  args: {
    slug: {
      type: 'positional',
      description: 'Data app slug to update (e.g. APP-1).',
      required: true,
    },
    title: { type: 'string', description: 'New title of the data app.' },
    file: {
      type: 'string',
      description:
        'Path to replacement single-file React source (index.tsx). Replaces the queries with those the file declares.',
      completion: 'file',
    },
    description: {
      type: 'string',
      description: 'New description of the data app.',
    },
  },
  async run({ args, execution, sink }) {
    const env = requireManagementPlane(execution.profile, {
      requirement: 'Updating a data app requires the management API',
    });
    const slug = dataAppSlug(args.slug);
    const file = nonEmptyString(args.file);
    const payload: DataAppPayload = {
      title: nonEmptyString(args.title),
      description: nonEmptyString(args.description),
      index_tsx: file && (await readAppSource(file)),
    };
    if (Object.values(payload).every(value => value === undefined)) {
      throw new CliError(
        'Provide at least one of --title, --description, or --file.'
      );
    }
    const dataApp = await sendDataAppRequest(
      env,
      'PATCH',
      `/${slug}`,
      execution,
      payload
    );
    await writeCommandOutput(
      {
        kind: 'normalized',
        data: { slug: dataApp.slug ?? slug, url: dataApp.url },
        humanText: `Updated ${dataApp.title ?? dataApp.slug ?? slug}.\n${dataApp.url ?? ''}`,
      },
      sink
    );
  },
});
