import { CliError } from '@/lib/errors.ts';
import type { ExecutionContext } from '@/lib/execution-context.ts';
import { sendHttp } from '@/lib/http-request.ts';
import { parseApiJson } from '@/lib/parse-api-json.ts';

export type DataAppPayload = {
  title?: string;
  description?: string;
  index_tsx?: string;
};

export type RemoteDataApp = DataAppPayload & { slug?: string; url?: string };

/** Sends a request to a `/data_apps` endpoint that answers with one data app. */
export async function sendDataAppRequest(
  env: string,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  execution: ExecutionContext,
  payload?: DataAppPayload
): Promise<RemoteDataApp> {
  const body = await sendHttp(
    {
      plane: 'management',
      method,
      endpoint: `/environments/${env}/data_apps${path}`,
      json: payload,
    },
    execution
  );
  const response = parseApiJson(body) as { data_app?: RemoteDataApp };
  return response.data_app ?? {};
}

export function dataAppSlug(slug: string): string {
  if (!slug || slug === '.' || slug === '..' || /[/\\?#]/.test(slug)) {
    throw new CliError('Provide a data app slug, e.g. APP-1.');
  }
  return slug;
}
