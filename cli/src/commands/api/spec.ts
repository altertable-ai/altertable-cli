import { defineCommand } from '@/lib/command.ts';

export const apiSpecCommand = defineCommand({
  metadata: {
    name: 'spec',
    description:
      'Print the bundled management OpenAPI specification (YAML by default; JSON with --json).',
    examples: ['altertable api spec', 'altertable api spec --json'],
  },
  async run({ sink }) {
    // Loaded on use: it brings the whole specification and a YAML parser.
    const { getOpenapiSpecJson, getOpenapiSpecYaml } =
      await import('@/commands/api/lib/openapi-spec.ts');
    if (sink.json) {
      sink.writeRaw(getOpenapiSpecJson());
    } else {
      sink.writeHuman(getOpenapiSpecYaml());
    }
  },
});
