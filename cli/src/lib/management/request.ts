import { httpSend } from '@/lib/http.ts';
import { parseApiJson } from '@/lib/parse-api-json.ts';

type ManagementRequest = {
  apiBase: string;
  authorization: string;
  method: string;
  endpoint: string;
  json?: unknown;
};

/**
 * Sends a management request with explicit credentials. Commands use `sendHttp`
 * instead; this is for flows that create or renew the credentials themselves.
 */
export async function sendManagementRequest({
  apiBase,
  authorization,
  method,
  endpoint,
  json,
}: ManagementRequest): Promise<unknown> {
  const response = await httpSend({
    method,
    url: `${apiBase}${encodeManagementEndpoint(endpoint)}`,
    authorization,
    body: json === undefined ? undefined : JSON.stringify(json),
    authPlane: 'management',
  });
  return parseApiJson(response);
}

export function encodeManagementEndpoint(endpoint: string): string {
  const queryStart = endpoint.indexOf('?');
  const path = queryStart === -1 ? endpoint : endpoint.slice(0, queryStart);
  const query = queryStart === -1 ? '' : endpoint.slice(queryStart);
  return `${path.split('/').map(encodeURIComponent).join('/')}${query}`;
}
