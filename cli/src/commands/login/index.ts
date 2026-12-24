import {
  loginServiceAccount,
  parseServiceAccountRequest,
  type LoginSession,
} from '@/commands/login/lib/service-account.ts';
import { defineCommand } from '@/lib/command.ts';
import { resolveManagementApiRoot } from '@/lib/config.ts';
import { assertRetrieved, ConfigurationError } from '@/lib/errors.ts';
import { clearProvisionedLakehouseCredential } from '@/lib/lakehouse-provision.ts';
import { sendManagementRequest } from '@/lib/management/request.ts';
import {
  formatWhoamiPrincipalLine,
  type WhoamiResponse,
} from '@/lib/management/whoami.ts';
import { runLoginFlow, type TokenResponse } from '@/lib/oauth-flow.ts';
import { clearOAuthTokens, storeOAuthTokens } from '@/lib/oauth-profile.ts';
import {
  profileExists,
  resolveWorkingProfile,
  setActiveProfile,
  assertNoEnvConfigMode,
} from '@/lib/profile-store.ts';
import {
  createEmptyProfile,
  deriveProfileName,
  profileHasAnyAuthConfigured,
  updateProfile,
} from '@/lib/profile/model.ts';
import {
  type OutputSink,
  getCliContext,
  isJsonOutput,
  setCliContext,
} from '@/lib/runtime.ts';
import { assertAllowedApiBase } from '@/lib/url-policy.ts';
import { span } from '@/ui/document.ts';
import { renderDisplayText } from '@/ui/terminal/styles.ts';

export const loginCommand = defineCommand({
  metadata: {
    name: 'login',
    commandGroup: 'platform',
    description: 'Sign in with your browser (OAuth) and store the session.',
    examples: [
      'altertable login',
      'altertable login --org brightfold --env staging',
      'altertable login --replace-profile',
      'altertable login --service-account "CI Bot" --scope analytics:ro',
      'altertable login --service-account "CI Bot" --scope ro',
    ],
  },
  args: {
    'control-plane-url': {
      type: 'string',
      description:
        'Control-plane server root to log in against; saved to the profile only on success (the CLI appends /oauth and /rest/v1). Default: https://app.altertable.ai',
    },
    'data-plane-url': {
      type: 'string',
      description:
        'Data-plane base URL saved to the profile only on successful login. Default: https://api.altertable.ai',
    },
    'allow-insecure-http': {
      type: 'boolean',
      description:
        'Allow http:// URLs other than localhost for --control-plane-url (for development only)',
    },
    'replace-profile': {
      type: 'boolean',
      description:
        'Store the login session in the current profile instead of switching profiles',
    },
    org: {
      type: 'string',
      valueHint: 'SLUG',
      description:
        'Preselect this organization in the browser authorization page',
    },
    env: {
      type: 'string',
      valueHint: 'SLUG',
      description:
        'Preselect this environment in the browser authorization page',
    },
    'service-account': {
      type: 'string',
      valueHint: 'LABEL',
      description:
        'Create an environment-scoped service account with this label and store its access token instead of your login session',
    },
    scope: {
      type: 'string',
      valueHint: 'MODE|CATALOG:MODE,...',
      description:
        'Request a service account limited to `ro` or `rw` on every catalog, or to specific catalogs, e.g. `analytics:ro,staging:rw` (requires --service-account). The catalog access the server actually grants is reported on success.',
    },
  },
  async run({ args, sink }) {
    const serviceAccount = parseServiceAccountRequest(args);
    for (const flag of ['org', 'env'] as const) {
      if (args[flag]?.trim() === '') {
        throw new ConfigurationError(`--${flag} requires a non-empty slug.`);
      }
    }
    const urlPolicy = { allowInsecureHttp: args['allow-insecure-http'] };
    const dataPlane = args['data-plane-url'] || undefined;
    if (dataPlane) assertAllowedApiBase(dataPlane, urlPolicy);
    assertNoEnvConfigMode();
    assertInteractiveLogin();

    const currentProfile = resolveWorkingProfile(getCliContext().profile);
    const controlPlane = args['control-plane-url']
      ? args['control-plane-url'].replace(/\/$/, '')
      : resolveManagementApiRoot(currentProfile);
    assertAllowedApiBase(controlPlane, urlPolicy);

    // The minted token, not the current profile's stored auth (which may be
    // another organization's session), decides who is signing in.
    const token = await runLoginFlow(sink, `${controlPlane}/oauth`, {
      organization: args.org,
      environment: args.env,
    });
    const whoami = (await sendManagementRequest({
      apiBase: `${controlPlane}/rest/v1`,
      authorization: `Bearer ${token.access_token}`,
      method: 'GET',
      endpoint: '/whoami',
    })) as WhoamiResponse;
    const session: LoginSession = {
      controlPlane,
      dataPlane,
      accessToken: token.access_token,
      whoami,
      environment: assertRetrieved(
        whoami.environment_slug,
        'login',
        'whoami.environment_slug'
      ),
    };

    if (serviceAccount) {
      await loginServiceAccount(session, serviceAccount, activateProfile, sink);
    } else {
      const target = args['replace-profile']
        ? { name: currentProfile, action: 'replaced current profile with' }
        : selectLoginProfile(session, currentProfile);
      storeLogin(session, token, target.name);
      writeLoggedIn(session, target, sink);
    }
  },
});

function assertInteractiveLogin(): void {
  if (isJsonOutput() || !process.stdin.isTTY) {
    throw new ConfigurationError(
      'altertable login needs an interactive terminal with a browser and does not support --json or --agent.\n' +
        'For headless setups, pipe a management key:\n' +
        `  printf '%s' "$KEY" | altertable profile configure --api-key-stdin --env <name>\n` +
        'Or set ALTERTABLE_API_KEY and ALTERTABLE_ENV.'
    );
  }
}

type LoginProfile = { name: string; action: string };

function selectLoginProfile(
  { whoami, environment }: LoginSession,
  currentProfile: string
): LoginProfile {
  // Sign into the current profile while it has no credentials of its own yet — a
  // fresh `default` or a just-created empty profile. Only branch to a new profile
  // once the current one is already authenticated, so a second login doesn't
  // clobber an existing session. (Env credentials never reach here — login is
  // refused up front while they are set.)
  const organizationSlug = whoami.organization?.slug;
  const name =
    organizationSlug && profileHasAnyAuthConfigured(currentProfile)
      ? deriveProfileName(organizationSlug, environment)
      : currentProfile;
  if (name === currentProfile) return { name, action: 'using profile' };

  const action = profileExists(name)
    ? 'using existing profile'
    : 'created profile';
  activateProfile(name);
  return { name, action };
}

function activateProfile(profileName: string): void {
  if (!profileExists(profileName)) {
    createEmptyProfile(profileName);
  }
  setActiveProfile(profileName);
  setCliContext({ ...getCliContext(), profile: profileName });
}

function storeLogin(
  { whoami, environment, controlPlane, dataPlane }: LoginSession,
  token: TokenResponse,
  profileName: string
): void {
  const { organization, principal } = whoami;
  updateProfile(profileName, {
    api_key_env: environment,
    organization_slug: organization?.slug,
    organization_name: organization?.name,
    principal_type: principal?.type,
    principal_name: principal?.name,
    principal_email: principal?.email ?? undefined,
    principal_slug: principal?.slug ?? undefined,
    api_base: dataPlane,
    management_api_base: controlPlane,
  });
  clearOAuthTokens(profileName);
  clearProvisionedLakehouseCredential(profileName);
  storeOAuthTokens(token, profileName);
}

function writeLoggedIn(
  { whoami, environment }: LoginSession,
  { name, action }: LoginProfile,
  sink: OutputSink
): void {
  const identity = formatWhoamiPrincipalLine(whoami);
  sink.writeHuman(
    renderDisplayText([
      span('✓', 'success'),
      span(
        ` Logged in (${identity}) — ${action} "${name}"; environment "${environment}".`
      ),
    ])
  );
}
