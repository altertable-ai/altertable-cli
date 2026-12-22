import {
  findApiOperation,
  formatApiOperation,
  formatApiRoutes,
} from '@/commands/api/lib/operations.ts';
import { OPENAPI_OPERATIONS } from '@/generated/openapi-operations.ts';
import { writeCommandOutput } from '@/lib/command-output.ts';
import { defineCommand } from '@/lib/command.ts';

export const apiRouteCommand = defineCommand({
  metadata: {
    name: 'route',
    description:
      'List management API paths and methods from the bundled OpenAPI spec.',
    examples: ['altertable api route', 'altertable api route createDatabase'],
  },
  args: {
    operation: {
      type: 'positional',
      description: 'Optional operationId to inspect, e.g. createDatabase',
      required: false,
    },
  },
  async run({ args, sink }) {
    if (args.operation) {
      const operation = findApiOperation(args.operation);
      await writeCommandOutput(
        {
          kind: 'normalized',
          data: operation,
          humanText: formatApiOperation(operation),
        },
        sink
      );
      return;
    }
    await writeCommandOutput(
      {
        kind: 'normalized',
        data: OPENAPI_OPERATIONS,
        humanText: formatApiRoutes(),
        pageHumanText: true,
      },
      sink
    );
  },
});

export const apiRoutesCommand = defineCommand({
  ...apiRouteCommand,
  metadata: {
    name: 'routes',
    hidden: true,
    description: 'Alias for altertable api route.',
  },
});
