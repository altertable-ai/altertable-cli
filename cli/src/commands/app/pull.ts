import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import {
  buildDataAppHttpRequest,
  dataAppSlugArg,
  type PublishedDataApp,
} from '@/commands/app/lib/remote.ts';
import { booleanArg, optionalStringArg } from '@/lib/args.ts';
import { requireManagementPlane } from '@/lib/auth.ts';
import { writeCommandOutput } from '@/lib/command-output.ts';
import { defineCommand } from '@/lib/command.ts';
import { CliError, HttpError } from '@/lib/errors.ts';
import type { ExecutionContext } from '@/lib/execution-context.ts';
import { sendHttp } from '@/lib/http-request.ts';
import { parseApiJson } from '@/lib/parse-api-json.ts';
import { span } from '@/ui/document.ts';
import { renderDisplayText } from '@/ui/terminal/styles.ts';

export const appPullCommand = defineCommand({
  metadata: {
    name: 'pull',
    description: 'Download the source of a data app to edit it locally.',
    examples: [
      'altertable app pull APP-1',
      'altertable app pull APP-1 --file apps/revenue.tsx',
      'altertable app pull APP-1 --file - | less',
    ],
  },
  args: {
    slug: {
      type: 'positional',
      description: 'Data app slug to pull (e.g. APP-1).',
      required: true,
    },
    file: {
      type: 'string',
      description:
        'Path to write the single-file React source to (default: index.tsx). Use - to print it to stdout.',
      completion: 'file',
    },
    force: {
      type: 'boolean',
      description: 'Overwrite the file if it already exists.',
    },
  },
  async run({ args, execution, sink }) {
    const env = requireManagementPlane(execution.profile, {
      requirement: 'Pulling a data app requires the management API',
    });
    const slug = dataAppSlugArg(args);
    const file = optionalStringArg(args, 'file') ?? 'index.tsx';
    const dataApp = await fetchDataApp(env, slug, execution);
    if (typeof dataApp.index_tsx !== 'string') {
      throw new CliError(`The API returned no source for data app ${slug}.`);
    }

    if (file === '-') {
      sink.writeRaw(dataApp.index_tsx);
      return;
    }
    await writeSource(file, dataApp.index_tsx, booleanArg(args, 'force'));
    const nextSteps = [
      `Preview: altertable app dev --file ${file}`,
      `Publish: altertable app update ${slug} --file ${file}`,
    ];
    await writeCommandOutput(
      {
        kind: 'normalized',
        data: {
          slug: dataApp.slug ?? slug,
          title: dataApp.title,
          url: dataApp.url,
          file,
        },
        humanText: `Pulled ${dataApp.title ?? slug} (${slug}) to ${file}.`,
        metadataLines: [
          '',
          ...nextSteps.map(step => renderDisplayText([span(step, 'subtle')])),
        ],
      },
      sink
    );
  },
});

async function fetchDataApp(
  env: string,
  slug: string,
  execution: ExecutionContext
): Promise<PublishedDataApp> {
  try {
    const response = parseApiJson(
      await sendHttp(
        buildDataAppHttpRequest(env, 'GET', `/data_apps/${slug}`),
        execution
      )
    ) as { data_app?: PublishedDataApp };
    return response.data_app ?? {};
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) {
      throw new HttpError({
        status: error.status,
        body: error.body,
        method: error.method,
        url: error.url,
        messageOverride: `Data app ${slug} was not found in environment ${env}.`,
      });
    }
    throw error;
  }
}

async function writeSource(
  file: string,
  source: string,
  overwrite: boolean
): Promise<void> {
  try {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, source, { flag: overwrite ? 'w' : 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new CliError(
        `${file} already exists. Pass --force to overwrite it, or --file to write elsewhere.`,
        { cause: error }
      );
    }
    throw new CliError(`Could not write source: ${file}`, { cause: error });
  }
}
