import { configFile, kvGet } from '@/lib/config-files.ts';
import { readEnv } from '@/lib/env.ts';
import { configGet } from '@/lib/profile-store.ts';
import { assertAllowedApiBase } from '@/lib/url-policy.ts';

export const DEFAULT_DATA_PLANE_URL = 'https://api.altertable.ai';
export const DEFAULT_CONTROL_PLANE_URL = 'https://app.altertable.ai';

export function configGetGlobal(key: string): string {
  return kvGet(configFile(), key);
}

export function resolveApiBase(profileName: string): string {
  return allowedBase(
    readEnv('ALTERTABLE_API_BASE') ||
      configGet('api_base', profileName) ||
      DEFAULT_DATA_PLANE_URL
  );
}

export function resolveManagementApiRoot(profileName: string): string {
  return allowedBase(
    readEnv('ALTERTABLE_MANAGEMENT_API_BASE') ||
      configGet('management_api_base', profileName) ||
      DEFAULT_CONTROL_PLANE_URL
  );
}

function allowedBase(url: string): string {
  const base = url.replace(/\/$/, '');
  assertAllowedApiBase(base, {
    allowInsecureHttp: readEnv('ALTERTABLE_ALLOW_INSECURE_HTTP'),
  });
  return base;
}

export function resolveManagementApiBase(profileName: string): string {
  return `${resolveManagementApiRoot(profileName)}/rest/v1`;
}

export function resolveOAuthBase(profileName: string): string {
  return `${resolveManagementApiRoot(profileName)}/oauth`;
}

export const MIN_QUERY_MAX_COLUMN_WIDTH = 8;
export const DEFAULT_QUERY_MAX_COLUMN_WIDTH = 32;

export function parseQueryMaxColumnWidth(value: string): number | undefined {
  const width = Number(value);
  return /^\d+$/.test(value) &&
    Number.isSafeInteger(width) &&
    width >= MIN_QUERY_MAX_COLUMN_WIDTH
    ? width
    : undefined;
}

export function queryDefaultMaxColumnWidth(): number {
  return (
    parseQueryMaxColumnWidth(configGetGlobal('query_max_width')) ??
    DEFAULT_QUERY_MAX_COLUMN_WIDTH
  );
}

export const QUERY_LAYOUTS = ['auto', 'table', 'line'] as const;
export type QueryLayout = (typeof QUERY_LAYOUTS)[number];

export function queryDefaultLayout(): QueryLayout {
  const value = configGetGlobal('query_layout');
  return QUERY_LAYOUTS.find(layout => layout === value) ?? 'auto';
}

export const PAGER_MODES = ['auto', 'always', 'never'] as const;
export type PagerMode = (typeof PAGER_MODES)[number];

export function queryDefaultPager(): PagerMode {
  const value = configGetGlobal('query_pager');
  return PAGER_MODES.find(mode => mode === value) ?? 'auto';
}
