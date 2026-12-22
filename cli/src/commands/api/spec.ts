import {
  getOpenapiSpecJson,
  getOpenapiSpecYaml,
} from '@/commands/api/lib/openapi-spec.ts';
import { defineCommand } from '@/lib/command.ts';

export const apiSpecCommand = defineCommand({
  metadata: {
    name: 'spec',
    description:
      'Print the bundled management OpenAPI specification (YAML by default; JSON with --json).',
    examples: ['altertable api spec', 'altertable api spec --json'],
  },
  run({ sink }) {
    if (sink.json) {
      sink.writeRaw(getOpenapiSpecJson());
    } else {
      sink.writeHuman(getOpenapiSpecYaml());
    }
  },
});
