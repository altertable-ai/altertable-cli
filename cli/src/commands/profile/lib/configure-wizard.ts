import {
  DEFAULT_CONTROL_PLANE_URL,
  DEFAULT_DATA_PLANE_URL,
} from '@/lib/config.ts';
import { CliError, ConfigurationError } from '@/lib/errors.ts';
import {
  configureProfile,
  type ConfigureOptions,
} from '@/lib/profile-configure.ts';
import type { ConfigureAuthPlane } from '@/lib/profile-status.ts';
import {
  ensureProfileExists,
  resolveWorkingProfile,
  configGet,
} from '@/lib/profile-store.ts';
import {
  deriveProfileName,
  detectConfiguredProfileAuth,
  type ProfileAuth,
} from '@/lib/profile/model.ts';
import {
  getCliContext,
  getOutputSink,
  isJsonOutput,
  type OutputSink,
} from '@/lib/runtime.ts';
import { secretExists, secretGet, type SecretKey } from '@/lib/secrets.ts';
import {
  document,
  section,
  span,
  text,
  type DisplayRow,
  type DisplayText,
} from '@/ui/document.ts';
import { defaultPrompts, PromptCancelled, type Prompts } from '@/ui/prompts.ts';
import { renderDocumentText, renderRows } from '@/ui/renderers/terminal.ts';
import {
  getTerminalWidth,
  getVisibleTextWidth,
  renderDisplayText,
} from '@/ui/terminal/styles.ts';

/** Names the profile after the organization and environment entered in the wizard. */
export const AUTO_PROFILE_NAME = 'auto';

type ConfigureWizardOptions = {
  /** Configure one plane without asking which. */
  scope?: ConfigureAuthPlane;
  profile?: string;
  allowInsecureHttp?: boolean;
  prompts?: Prompts;
  sink?: OutputSink;
};

export async function runConfigureWizard({
  scope,
  profile,
  allowInsecureHttp,
  prompts = defaultPrompts,
  sink = getOutputSink(),
}: ConfigureWizardOptions = {}): Promise<void> {
  if (isJsonOutput()) {
    throw new ConfigurationError(
      'Interactive configure does not support --json or --agent. Use credential flags instead.'
    );
  }
  if (!process.stdin.isTTY) {
    throw new ConfigurationError(
      'Interactive configure requires a TTY. Examples:\n' +
        `  printf '%s' "$KEY" | altertable profile configure --api-key-stdin --env production\n` +
        `  printf '%s' "$PASS" | altertable profile configure --user brightfold_prod --password-stdin`
    );
  }

  const isAutoProfile = profile === AUTO_PROFILE_NAME;
  // Until the wizard knows the name of an auto profile, defaults come from the
  // current one.
  let profileName =
    profile && !isAutoProfile
      ? profile
      : resolveWorkingProfile(getCliContext().profile);
  ensureProfileExists(profileName);

  try {
    const planes = scope ? [scope] : await promptPlanes(prompts, profileName);
    if (isAutoProfile && !planes.includes('management')) {
      throw new CliError(
        '--profile auto requires management configuration so the environment is known.'
      );
    }

    for (const plane of planes) {
      let credential: ConfigureOptions;
      if (plane === 'management') {
        const management = await promptManagementCredential(
          prompts,
          profileName,
          isAutoProfile
        );
        if (management.organization) {
          profileName = deriveProfileName(
            management.organization,
            management.env
          );
        }
        credential = management;
      } else {
        credential = await promptLakehouseCredential(prompts, profileName);
      }
      await configureProfile(
        {
          ...credential,
          profile: profileName,
          allowInsecureHttp,
          interactive: true,
        },
        sink
      );
    }

    writeOutro(sink, planes, profileName);
  } catch (error) {
    if (error instanceof PromptCancelled) {
      sink.writeMetadata([
        renderDisplayText([span('Configuration cancelled.', 'subtle')]),
      ]);
    }
    throw error;
  }
}

async function promptPlanes(
  prompts: Prompts,
  profileName: string
): Promise<ConfigureAuthPlane[]> {
  const auth = detectConfiguredProfileAuth(profileName);
  const hasManagement = auth.management !== 'none';
  const hasLakehouse = auth.lakehouse !== 'none';
  const management = {
    value: 'management',
    label: planeLabel('Management', managementDetail(auth, profileName)),
  };
  const lakehouse = {
    value: 'lakehouse',
    label: planeLabel('Lakehouse', lakehouseDetail(auth, profileName)),
  };
  const both = {
    value: 'both',
    label: renderDisplayText([span('Both', 'strong')]),
  };

  // Offer what is missing first; ask for both when neither or both are set.
  const [options, defaultValue] =
    hasManagement && hasLakehouse
      ? [[management, lakehouse, both], 'both']
      : hasManagement
        ? [[lakehouse, management], 'lakehouse']
        : hasLakehouse
          ? [[management, lakehouse], 'management']
          : [[both, management, lakehouse], 'both'];
  const selection = await prompts.readSelect(
    'What to configure?',
    options,
    defaultValue,
    { leadingNewline: false }
  );
  return selection === 'both'
    ? ['management', 'lakehouse']
    : [selection as ConfigureAuthPlane];
}

function planeLabel(name: string, detail: string | undefined): string {
  return renderDisplayText([
    span(name, 'strong'),
    detail ? span(` ${detail}`, 'subtle') : span(' not set', 'muted'),
  ]);
}

function managementDetail(
  auth: ProfileAuth,
  profileName: string
): string | undefined {
  const env = configGet('api_key_env', profileName);
  switch (auth.management) {
    case 'oauth':
      return env ? `OAuth login (${env})` : 'OAuth login';
    case 'api_key':
      return env || 'unknown';
    case 'none':
      return undefined;
  }
}

function lakehouseDetail(
  auth: ProfileAuth,
  profileName: string
): string | undefined {
  switch (auth.lakehouse) {
    case 'basic_token':
      return 'basic token';
    case 'username_password':
      return configGet('user', profileName) || 'unknown';
    case 'none':
      return undefined;
  }
}

async function promptManagementCredential(
  prompts: Prompts,
  profileName: string,
  askOrganization: boolean
): Promise<ConfigureOptions & { env: string }> {
  prompts.writePrompt(
    `\n${renderDisplayText([span('Management', 'accent')])}\n`
  );
  const env = await promptLine(
    prompts,
    'Environment',
    configGet('api_key_env', profileName) || 'production'
  );
  const organization = askOrganization
    ? await promptLine(
        prompts,
        'Organization slug',
        configGet('organization_slug', profileName)
      )
    : undefined;
  if (askOrganization && !organization) {
    throw new CliError('Organization slug is required for --profile auto.');
  }
  const apiKey = await promptStoredSecret(
    prompts,
    'api-key',
    'API key',
    profileName
  );
  const controlPlaneUrl = await promptEndpoint(
    prompts,
    'control plane',
    DEFAULT_CONTROL_PLANE_URL
  );
  return { apiKey, env, organization, controlPlaneUrl };
}

async function promptLakehouseCredential(
  prompts: Prompts,
  profileName: string
): Promise<ConfigureOptions> {
  const method = await prompts.readSelect(
    renderDisplayText([span('Lakehouse', 'accent'), span('  auth', 'subtle')]),
    [
      { value: 'user-password', label: 'Username and password' },
      { value: 'basic-token', label: 'Basic token' },
    ],
    'user-password'
  );
  if (method === 'basic-token') {
    return { basicToken: await promptSecret(prompts, 'Basic token') };
  }

  const user = await promptLine(
    prompts,
    'Username',
    configGet('user', profileName)
  );
  if (!user) {
    throw new CliError('Username is required.');
  }
  const password = await promptStoredSecret(
    prompts,
    'lakehouse/password',
    'Password',
    profileName
  );
  const dataPlaneUrl = await promptEndpoint(
    prompts,
    'data plane',
    DEFAULT_DATA_PLANE_URL
  );
  return { user, password, dataPlaneUrl };
}

/** Reads a line, showing the value that an empty answer keeps. */
async function promptLine(
  prompts: Prompts,
  label: string,
  current: string
): Promise<string> {
  const answer = await prompts.readLine(
    renderDisplayText(
      current
        ? [span(`${label} `), span(`[${current}]`, 'subtle'), span(': ')]
        : [span(label, 'accent'), span(': ')]
    )
  );
  return answer || current;
}

async function promptStoredSecret(
  prompts: Prompts,
  key: SecretKey,
  label: string,
  profileName: string
): Promise<string> {
  const name = label === 'API key' ? label : label.toLowerCase();
  if (
    secretExists(key, profileName) &&
    (await prompts.readConfirm(`Keep existing ${name}?`, true))
  ) {
    return secretGet(key, profileName);
  }
  return promptSecret(prompts, label);
}

async function promptSecret(prompts: Prompts, label: string): Promise<string> {
  const secret = await prompts.readPassword(
    renderDisplayText([
      span(label, 'accent'),
      span(' (hidden)', 'subtle'),
      span(': '),
    ])
  );
  if (!secret) {
    throw new CliError(`${label} is required.`);
  }
  return secret;
}

/** Undefined keeps the default, so a later change of default reaches the profile. */
async function promptEndpoint(
  prompts: Prompts,
  name: 'control plane' | 'data plane',
  defaultUrl: string
): Promise<string | undefined> {
  const url = span(defaultUrl, 'accent', defaultUrl);
  const useDefault = await prompts.readConfirm(
    renderDisplayText([span(`Default ${name} `), url, span('?')]),
    true
  );
  if (useDefault) return undefined;
  const label = name === 'control plane' ? 'Control plane' : 'Data plane';
  const answer = await prompts.readLine(
    renderDisplayText([
      span(`${label} [`, 'subtle'),
      url,
      span(']: ', 'subtle'),
    ])
  );
  return answer || defaultUrl;
}

function writeOutro(
  sink: OutputSink,
  planes: readonly ConfigureAuthPlane[],
  profileName: string
): void {
  sink.writeMetadata([
    '',
    ...renderRows(savedCredentialRows(planes, profileName)),
    '',
    formatNextCommands(planes),
    '',
  ]);
}

function savedCredentialRows(
  planes: readonly ConfigureAuthPlane[],
  profileName: string
): DisplayRow[] {
  return planes.flatMap((plane): DisplayRow[] => {
    if (plane === 'management') {
      return [
        { label: 'Authentication:', value: 'management API key' },
        {
          label: 'environment:',
          value: configGet('api_key_env', profileName),
          level: 1,
        },
        { label: 'api key:', value: 'set', level: 1 },
      ];
    }
    if (detectConfiguredProfileAuth(profileName).lakehouse === 'basic_token') {
      return [
        { label: 'Authentication:', value: 'lakehouse Basic token' },
        { label: 'basic token:', value: 'set', level: 1 },
      ];
    }
    return [
      { label: 'Authentication:', value: 'lakehouse username/password' },
      { label: 'user:', value: configGet('user', profileName), level: 1 },
      { label: 'password:', value: 'set', level: 1 },
    ];
  });
}

/** The suggested commands on one line when they fit, one per line otherwise. */
function formatNextCommands(planes: readonly ConfigureAuthPlane[]): string {
  const commands = planes.map(plane =>
    span(
      plane === 'management'
        ? 'altertable profile show'
        : 'altertable query "SELECT 1"',
      'accent'
    )
  );
  const heading: DisplayText = [span('Next:', 'muted')];
  const render = (lines: DisplayText[]) =>
    renderDocumentText(document(section(text(lines))));

  const compact = render([heading, ...commands.map(command => [command])]);
  return getVisibleTextWidth(compact) <= getTerminalWidth()
    ? compact
    : render([heading, ...commands.map(command => [span('  '), command])]);
}
