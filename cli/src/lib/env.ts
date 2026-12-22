import { ConfigurationError } from '@/lib/errors.ts';

type EnvSource = Readonly<Record<string, string | undefined>>;

function optional(value: string | undefined): string | undefined {
  return value === undefined || value.length === 0 ? undefined : value;
}

function oneOf<const TValue extends string>(
  values: readonly TValue[]
): (value: string | undefined, name: string) => TValue | undefined {
  return (value, name) => {
    const present = optional(value);
    if (present === undefined) {
      return undefined;
    }
    if (values.includes(present as TValue)) {
      return present as TValue;
    }
    throw invalidValue(name, present, `one of: ${values.join(', ')}`);
  };
}

function booleanValue(
  value: string | undefined,
  name: string
): boolean | undefined {
  const present = optional(value)?.toLowerCase();
  if (present === undefined) {
    return undefined;
  }
  if (present === '1' || present === 'true') {
    return true;
  }
  if (present === '0' || present === 'false') {
    return false;
  }
  throw invalidValue(name, value ?? '', 'true, false, 1, or 0');
}

function port(value: string | undefined, name: string): number | undefined {
  const present = optional(value);
  if (present === undefined) {
    return undefined;
  }
  if (!/^\d+$/.test(present)) {
    throw invalidValue(name, present, 'an integer from 0 to 65535');
  }
  const parsed = Number(present);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 65_535) {
    throw invalidValue(name, present, 'an integer from 0 to 65535');
  }
  return parsed;
}

function invalidValue(
  name: string,
  value: string,
  expectation: string
): ConfigurationError {
  return new ConfigurationError(
    `Invalid ${name} value ${JSON.stringify(value)}; expected ${expectation}.`
  );
}

const ENV_SCHEMA = {
  ALTERTABLE_AGENT_MODE: booleanValue,
  ALTERTABLE_ALLOW_INSECURE_HTTP: booleanValue,
  ALTERTABLE_API_BASE: optional,
  ALTERTABLE_API_KEY: optional,
  ALTERTABLE_BASIC_AUTH_TOKEN: optional,
  ALTERTABLE_COLOR: oneOf(['auto', 'always', 'never'] as const),
  ALTERTABLE_CONFIG_HOME: optional,
  ALTERTABLE_DOCKER_PASSWORD: optional,
  ALTERTABLE_DOCKER_USER: optional,
  ALTERTABLE_ENV: optional,
  ALTERTABLE_HTTP_LOG: optional,
  ALTERTABLE_IGNORE_SSL_ERRORS: booleanValue,
  ALTERTABLE_LAKEHOUSE_PASSWORD: optional,
  ALTERTABLE_LAKEHOUSE_USERNAME: optional,
  ALTERTABLE_MANAGEMENT_API_BASE: optional,
  ALTERTABLE_MOCK_HTTP_FILE: optional,
  ALTERTABLE_MOCK_USERS: optional,
  ALTERTABLE_NO_UPDATE_CHECK: booleanValue,
  ALTERTABLE_OAUTH_CLIENT_ID: optional,
  ALTERTABLE_OAUTH_REDIRECT_PORT: port,
  ALTERTABLE_OAUTH_SCOPE: optional,
  ALTERTABLE_PROFILE: optional,
  ALTERTABLE_SECRET_BACKEND: oneOf(['file', 'keychain', 'windows'] as const),
  ALTERTABLE_UPDATE_CHECK: oneOf(['0', '1', 'false', 'true', 'never'] as const),
  ALTERTABLE_UPDATE_GITHUB_REPO: optional,
  ALTERTABLE_UPDATE_INSTALL_METHOD: oneOf([
    'auto',
    'package-manager',
    'github-binary',
  ] as const),
  ALTERTABLE_UPDATE_INSTALLER: oneOf(['bun', 'npm', 'pnpm', 'yarn'] as const),
  ALTERTABLE_UPDATE_REGISTRY_URL: optional,
  ALTERTABLE_UPDATE_SOURCE: oneOf(['npm', 'github'] as const),
  BUN_INSTALL: optional,
  CI: optional,
  COLUMNS: optional,
  FORCE_COLOR: optional,
  GHOSTTY_RESOURCES_DIR: optional,
  HOME: optional,
  NO_COLOR: optional,
  OSC_HYPERLINK: optional,
  PATH: optional,
  SHELL: optional,
  SSH_CONNECTION: optional,
  TERM: optional,
  TERM_PROGRAM: optional,
  TEST: optional,
  WT_SESSION: optional,
  XDG_CONFIG_HOME: optional,
  XDG_DATA_HOME: optional,
  npm_config_user_agent: optional,
} as const;

export type EnvName = keyof typeof ENV_SCHEMA;
export type EnvValue<TName extends EnvName> = ReturnType<
  (typeof ENV_SCHEMA)[TName]
>;

export function readEnv<TName extends EnvName>(name: TName): EnvValue<TName> {
  return readEnvFrom(process.env, name);
}

export function readEnvFrom<TName extends EnvName>(
  source: EnvSource,
  name: TName
): EnvValue<TName> {
  return ENV_SCHEMA[name](source[name], name) as EnvValue<TName>;
}

export function setEnv<TName extends EnvName>(
  name: TName,
  value: string
): void {
  ENV_SCHEMA[name](value, name);
  process.env[name] = value;
}

export function unsetEnv(name: EnvName): void {
  delete process.env[name];
}

export function copyProcessEnv(): NodeJS.ProcessEnv {
  return { ...process.env };
}

function assertCoherentEnvConfig(source: EnvSource): void {
  const user = readEnvFrom(source, 'ALTERTABLE_LAKEHOUSE_USERNAME');
  const password = readEnvFrom(source, 'ALTERTABLE_LAKEHOUSE_PASSWORD');
  if (Boolean(user) !== Boolean(password)) {
    const set = user
      ? 'ALTERTABLE_LAKEHOUSE_USERNAME'
      : 'ALTERTABLE_LAKEHOUSE_PASSWORD';
    const missing = user
      ? 'ALTERTABLE_LAKEHOUSE_PASSWORD'
      : 'ALTERTABLE_LAKEHOUSE_USERNAME';
    throw new ConfigurationError(
      `${set} is set but ${missing} is not; set both or neither.`
    );
  }

  const hasCredential = Boolean(
    readEnvFrom(source, 'ALTERTABLE_API_KEY') ||
    readEnvFrom(source, 'ALTERTABLE_BASIC_AUTH_TOKEN') ||
    (user && password)
  );
  if (hasCredential) {
    return;
  }
  const credentialless = (
    [
      'ALTERTABLE_ENV',
      'ALTERTABLE_API_BASE',
      'ALTERTABLE_MANAGEMENT_API_BASE',
    ] as const
  ).filter(name => readEnvFrom(source, name));
  if (credentialless.length > 0) {
    throw new ConfigurationError(
      [
        `Incomplete environment configuration: ${credentialless.join(', ')} ${credentialless.length === 1 ? 'is' : 'are'} set without credentials, and environment configuration replaces stored profiles entirely.`,
        'Set ALTERTABLE_API_KEY, ALTERTABLE_BASIC_AUTH_TOKEN, or ALTERTABLE_LAKEHOUSE_USERNAME/PASSWORD — or unset these variables to use stored profiles.',
      ].join('\n')
    );
  }
}

export function validateEnvironment(source: EnvSource = process.env): void {
  for (const name of Object.keys(ENV_SCHEMA) as EnvName[]) {
    if (name.startsWith('ALTERTABLE_')) {
      readEnvFrom(source, name);
    }
  }
  assertCoherentEnvConfig(source);
}

/** Variables that replace stored profiles when any of them is set. */
const CONFIG_ENV_NAMES = [
  'ALTERTABLE_API_KEY',
  'ALTERTABLE_BASIC_AUTH_TOKEN',
  'ALTERTABLE_LAKEHOUSE_USERNAME',
  'ALTERTABLE_LAKEHOUSE_PASSWORD',
  'ALTERTABLE_ENV',
  'ALTERTABLE_API_BASE',
  'ALTERTABLE_MANAGEMENT_API_BASE',
] as const satisfies readonly EnvName[];

export function configuredEnvConfig(
  source: EnvSource = process.env
): { name: EnvName; display: string }[] {
  return CONFIG_ENV_NAMES.flatMap(name => {
    const value = readEnvFrom(source, name);
    return value
      ? [{ name, display: isSecretEnv(name) ? 'set (hidden)' : value }]
      : [];
  });
}

/** Credential variables are named for what they hold, so the name decides. */
export function isSecretEnv(name: EnvName): boolean {
  return /_(?:KEY|PASSWORD|SECRET|TOKEN)$/.test(name);
}

/** The variables currently in effect, one per line, without secret values. */
export function describeEnvConfig(): string {
  return [
    'Currently configured:',
    ...configuredEnvConfig().map(
      ({ name, display }) => `  ${name.padEnd(32)} ${display}`
    ),
  ].join('\n');
}
