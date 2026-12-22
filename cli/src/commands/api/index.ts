import { buildApiRequest } from '@/commands/api/lib/request.ts';
import { apiRouteCommand, apiRoutesCommand } from '@/commands/api/routes.ts';
import { apiSpecCommand } from '@/commands/api/spec.ts';
import { writeCommandOutput } from '@/lib/command-output.ts';
import { defineCommand } from '@/lib/command.ts';
import { sendHttp } from '@/lib/http-request.ts';

export const apiCommand = defineCommand({
  metadata: {
    name: 'api',
    commandGroup: 'platform',
    description: 'Management REST API — HTTP invoker and OpenAPI spec.',
    examples: [
      'altertable api /whoami',
      'altertable api route',
      'altertable api /environments/production/connections',
      'altertable api /service_accounts -X POST -F label="CI Bot"',
    ],
  },
  args: {
    method: {
      type: 'enum',
      alias: 'X',
      description:
        'HTTP method override (default GET, or POST when fields/input are provided)',
      options: ['GET', 'POST', 'PATCH', 'DELETE', 'PUT'],
    },
    endpoint: {
      type: 'positional',
      description: 'Path under /rest/v1, e.g. /whoami',
      required: false,
      directRequired: true,
    },
    'raw-field': {
      type: 'string',
      alias: 'f',
      repeatable: true,
      description:
        'String request parameter key=value (repeatable; gh api -f semantics)',
    },
    field: {
      type: 'string',
      alias: 'F',
      repeatable: true,
      description:
        'Typed request parameter key=value (true, false, null, integers; repeatable)',
    },
    input: {
      type: 'string',
      description: 'File to use as the request body; use - for stdin',
    },
    env: {
      type: 'string',
      description: 'Replace {environment_id} in the path',
    },
    format: {
      type: 'enum',
      description: 'Serialized output format; use global --json for JSON',
      options: ['csv', 'markdown'],
    },
  },
  subcommands: {
    route: apiRouteCommand,
    routes: apiRoutesCommand,
    spec: apiSpecCommand,
  },
  async run({ args, execution, sink }) {
    const request = buildApiRequest(args);
    const body = await sendHttp(request, execution);
    if (body.trim() !== '') {
      await writeCommandOutput(
        { kind: 'tabular', body, format: args.format },
        sink
      );
    } else if (request.method === 'DELETE' && sink.json) {
      sink.writeJson({ deleted: true });
    }
  },
});
