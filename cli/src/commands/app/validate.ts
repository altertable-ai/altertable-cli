import { readAppSource } from '@/commands/app/lib/source.ts';
import { requireManagementPlane } from '@/lib/auth.ts';
import { writeCommandOutput } from '@/lib/command-output.ts';
import { defineCommand } from '@/lib/command.ts';
import { EXIT_VALIDATION } from '@/lib/errors.ts';
import { sendHttp } from '@/lib/http-request.ts';
import { parseApiJson } from '@/lib/parse-api-json.ts';

export const appValidateCommand = defineCommand({
  metadata: {
    name: 'validate',
    description: 'Type-check and bundle a data app from source without saving.',
    examples: ['altertable app validate --file index.tsx'],
  },
  args: {
    file: {
      type: 'string',
      description:
        'Path to the single-file React source (index.tsx). Queries are declared in the file via defineDataApp.',
      required: true,
      completion: 'file',
    },
  },
  async run({ args, execution, sink }) {
    const env = requireManagementPlane(execution.profile, {
      requirement: 'Validating a data app requires the management API',
    });
    const body = await sendHttp(
      {
        plane: 'management',
        method: 'POST',
        endpoint: `/environments/${env}/data_apps/validate`,
        json: { index_tsx: await readAppSource(args.file) },
      },
      execution
    );
    const response = parseApiJson(body) as ValidationResponse;
    await writeCommandOutput(
      {
        kind: 'normalized',
        data: response,
        humanText: formatValidationSummary(response),
      },
      sink
    );
    return { exitCode: response.errors?.length ? EXIT_VALIDATION : 0 };
  },
});

type ValidationResponse = {
  errors?: ValidationDiagnostic[] | null;
  warnings?: ValidationDiagnostic[] | null;
};

function formatValidationSummary(response: ValidationResponse): string {
  const errors = response.errors ?? [];
  const warnings = response.warnings ?? [];
  if (errors.length === 0 && warnings.length === 0) {
    return 'Data app is valid.';
  }
  return [
    ...errors.map(error => formatDiagnostic('error', error)),
    ...warnings.map(warning => formatDiagnostic('warning', warning)),
  ].join('\n');
}

type ValidationDiagnostic = {
  message?: string;
  line?: number | null;
  column?: number | null;
  source?: string;
};

function formatDiagnostic(
  kind: 'error' | 'warning',
  { message = 'unknown', line, column, source }: ValidationDiagnostic
): string {
  const label = source === undefined ? kind : `${kind} [${source}]`;
  const position = [line, line == null ? undefined : column].filter(
    part => part != null
  );
  return `${[label, ...position].join(':')}: ${message}`;
}
