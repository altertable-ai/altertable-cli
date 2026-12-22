import { requireManagementPlane } from '@/lib/auth.ts';
import { defineCommand } from '@/lib/command.ts';
import { sendHttp } from '@/lib/http-request.ts';
import { parseApiJson } from '@/lib/parse-api-json.ts';

export const catalogsCreateCommand = defineCommand({
  metadata: {
    name: 'create',
    description: 'Create an Altertable catalog.',
    examples: ['altertable catalog create Analytics'],
  },
  args: {
    name: {
      type: 'positional',
      description: 'Catalog name',
      required: true,
    },
  },
  async run({ args, execution, sink }) {
    const env = requireManagementPlane(execution.profile, {
      requirement: 'Creating a catalog requires the management API',
    });
    const { name } = args;
    const response = await sendHttp(
      {
        plane: 'management',
        method: 'POST',
        endpoint: `/environments/${env}/databases`,
        json: { name, engine: 'altertable' },
      },
      execution
    );
    if (sink.json) {
      sink.writeRaw(response);
      return;
    }
    const { database } = parseApiJson(response) as {
      database?: { slug?: string; name?: string; engine?: string };
    };
    sink.writeHuman(
      `Created catalog "${database?.name ?? name}" (slug: ${database?.slug ?? ''}, engine: ${database?.engine ?? 'altertable'}, environment: ${env}).`
    );
  },
});
