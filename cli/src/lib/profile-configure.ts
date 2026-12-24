import { readFileSync } from 'node:fs';

import { writeCommandOutput } from '@/lib/command-output.ts';
import { assertSingleLine } from '@/lib/config-files.ts';
import { CliError } from '@/lib/errors.ts';
import { clearProvisionedLakehouseCredential } from '@/lib/lakehouse-provision.ts';
import { clearOAuthTokens } from '@/lib/oauth-profile.ts';
import {
  configSet,
  ensureProfileExists,
  resolveWorkingProfile,
} from '@/lib/profile-store.ts';
import { touchProfile } from '@/lib/profile/model.ts';
import {
  getCliContext,
  getOutputSink,
  type OutputSink,
} from '@/lib/runtime.ts';
import { secretDelete, secretSet } from '@/lib/secrets.ts';
import { assertAllowedApiBase } from '@/lib/url-policy.ts';
import { writeCliWarning } from '@/lib/warnings.ts';
import { span } from '@/ui/document.ts';
import { renderDisplayText } from '@/ui/terminal/styles.ts';

export type ConfigureOptions = {
  profile?: string;
  user?: string;
  password?: string;
  passwordStdin?: boolean;
  basicToken?: string;
  apiKey?: string;
  apiKeyStdin?: boolean;
  env?: string;
  organization?: string;
  dataPlaneUrl?: string;
  controlPlaneUrl?: string;
  allowInsecureHttp?: boolean;
  /** Secrets were typed into the wizard, not passed as CLI flags. */
  interactive?: boolean;
};

/** Saves one credential, endpoints, or both to a profile, creating it if needed. */
export async function configureProfile(
  options: ConfigureOptions,
  sink: OutputSink = getOutputSink()
): Promise<void> {
  const fromArgv =
    !options.interactive &&
    ((Boolean(options.password) && !options.passwordStdin) ||
      (Boolean(options.apiKey) && !options.apiKeyStdin));
  if (fromArgv) {
    writeCliWarning(
      {
        code: 'secret_in_argv',
        message:
          'Secrets passed on the command line are visible in process listings. Prefer --password-stdin or --api-key-stdin.',
      },
      sink
    );
  }

  const { dataPlaneUrl, controlPlaneUrl, allowInsecureHttp } = options;
  const credential = resolveCredential(options);
  for (const url of [dataPlaneUrl, controlPlaneUrl]) {
    if (url) assertAllowedApiBase(url, { allowInsecureHttp });
  }
  for (const [name, value] of Object.entries(credential ?? {})) {
    assertSingleLine(name, value ?? '');
  }

  const profileName =
    options.profile || resolveWorkingProfile(getCliContext().profile);
  ensureProfileExists(profileName);
  if (credential) {
    saveCredential(credential, profileName, fromArgv);
  }
  // A new credential goes with its own endpoints, so it resets the ones not given.
  if (dataPlaneUrl || credential) {
    configSet('api_base', dataPlaneUrl ?? '', profileName);
  }
  if (controlPlaneUrl || credential) {
    configSet('management_api_base', controlPlaneUrl ?? '', profileName);
  }
  touchProfile(profileName);

  await writeCommandOutput(
    {
      kind: 'normalized',
      data: {
        configured: true,
        profile: profileName,
        saved: [
          ...(credential ? [credential.kind] : []),
          ...(dataPlaneUrl ? ['data_plane_url'] : []),
          ...(controlPlaneUrl ? ['control_plane_url'] : []),
        ],
        ...(credential?.kind === 'management_api_key'
          ? { environment: credential.env }
          : {}),
        ...(credential?.kind === 'lakehouse_credentials'
          ? { user: credential.user }
          : {}),
      },
      humanText: renderDisplayText([
        span(
          credential
            ? describeCredential(credential)
            : `Saved data plane URL ${dataPlaneUrl}.`,
          'subtle'
        ),
      ]),
    },
    sink
  );
}

type Credential =
  | {
      kind: 'management_api_key';
      apiKey: string;
      env: string;
      organization?: string;
    }
  | { kind: 'lakehouse_basic_token'; token: string }
  | { kind: 'lakehouse_credentials'; user: string; password: string };

/** The one credential the options describe, or undefined when they only set a URL. */
function resolveCredential(options: ConfigureOptions): Credential | undefined {
  const { user, basicToken, env, organization } = options;
  const password = options.passwordStdin
    ? readSecretFromStdin()
    : options.password;
  const apiKey = options.apiKeyStdin ? readSecretFromStdin() : options.apiKey;

  const hasUserOrPassword = Boolean(user || password);
  if (hasUserOrPassword && basicToken) {
    throw new CliError(
      'Choose a single lakehouse authentication mechanism: --user/--password or --basic-token.'
    );
  }
  if (apiKey && (hasUserOrPassword || basicToken)) {
    throw new CliError(
      'Choose a single authentication mechanism per configure invocation: lakehouse credentials or --api-key.'
    );
  }
  if (env && !apiKey) {
    throw new CliError('--env applies only to --api-key.');
  }

  if (apiKey) {
    if (!env) throw new CliError('--api-key requires --env <name>.');
    return { kind: 'management_api_key', apiKey, env, organization };
  }
  if (basicToken) return { kind: 'lakehouse_basic_token', token: basicToken };
  if (hasUserOrPassword) {
    if (!user || !password) {
      throw new CliError('--user and --password must be provided together.');
    }
    return { kind: 'lakehouse_credentials', user, password };
  }

  if (options.controlPlaneUrl) {
    throw new CliError(
      '--control-plane-url must be set together with a credential.'
    );
  }
  if (!options.dataPlaneUrl) {
    throw new CliError(
      'Nothing to configure. Use --user/--password, --basic-token, or --api-key --env <name>.'
    );
  }
  return undefined;
}

function readSecretFromStdin(): string {
  // Bun's asynchronous stdin read can let Windows exit before credentials are saved.
  return readFileSync(0, 'utf8').replace(/\r?\n$/, '');
}

/** Saves the new secret before removing the ones it replaces, so a failure loses nothing. */
function saveCredential(
  credential: Credential,
  profileName: string,
  fromArgv: boolean
): void {
  switch (credential.kind) {
    case 'management_api_key':
      secretSet('api-key', credential.apiKey, profileName, { fromArgv });
      configSet('api_key_env', credential.env, profileName);
      if (credential.organization) {
        configSet('organization_slug', credential.organization, profileName);
      }
      clearOAuthTokens(profileName);
      clearProvisionedLakehouseCredential(profileName);
      return;
    case 'lakehouse_basic_token':
      secretSet('lakehouse/basic-token', credential.token, profileName);
      configSet('lakehouse_credential_expiry', '', profileName);
      secretDelete('lakehouse/password', profileName);
      configSet('user', '', profileName);
      return;
    case 'lakehouse_credentials':
      secretSet('lakehouse/password', credential.password, profileName, {
        fromArgv,
      });
      configSet('user', credential.user, profileName);
      secretDelete('lakehouse/basic-token', profileName);
      configSet('lakehouse_credential_expiry', '', profileName);
  }
}

function describeCredential(credential: Credential): string {
  switch (credential.kind) {
    case 'management_api_key':
      return `Saved management API key for environment ${credential.env}.`;
    case 'lakehouse_basic_token':
      return 'Saved lakehouse Basic token.';
    case 'lakehouse_credentials':
      return `Saved lakehouse credentials for user ${credential.user}.`;
  }
}
