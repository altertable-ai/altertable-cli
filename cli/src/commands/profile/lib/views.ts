import {
  type ConfigureAuthPlane,
  type ConfigureVerifyResult,
  formatConfigureVerifyRemediation,
} from '@/lib/profile-status.ts';
import { isFromEnvProfile } from '@/lib/profile-store.ts';
import type { ProfileInspect, ProfileSummary } from '@/lib/profile/model.ts';
import {
  document,
  rows,
  section,
  span,
  table,
  text,
  type DisplayDocument,
  type DisplayRow,
  type DisplayText,
} from '@/ui/document.ts';
import type { SelectOption } from '@/ui/prompts.ts';
import { TERMINAL_INDENT } from '@/ui/renderers/terminal.ts';

const ACTIVE_PROFILE_MARK = '✓';
const INACTIVE_PROFILE_MARK = ' ';
const PROFILE_NAME_HEADER = `${INACTIVE_PROFILE_MARK} NAME`;

function linkedUrl(value: string): DisplayText {
  return /^https?:\/\//.test(value) ? [span(value, 'accent', value)] : value;
}

function profileInspectRows(profile: ProfileInspect): DisplayRow[] {
  // The env pseudo-profile has no stored name/status; a heading line replaces
  // them (see buildProfileInspectView).
  const identityRows: DisplayRow[] = isFromEnvProfile(profile.name)
    ? []
    : [
        {
          label: 'Profile',
          value: `${profile.name}${profile.active ? ' (active)' : ''}`,
        },
        { label: 'Status', value: profile.status },
      ];
  return [
    ...identityRows,
    { label: 'Principal', value: formatProfilePrincipal(profile) },
    { label: 'Organization', value: profile.organization.slug ?? 'not set' },
    { label: 'Environment', value: profile.environment ?? 'not set' },
    { label: 'Management auth', value: profile.auth.management },
    { label: 'Lakehouse auth', value: profile.auth.lakehouse },
    {
      label: 'OAuth expires',
      value: profile.timestamps.oauth_expires_at ?? 'not set',
    },
    {
      label: 'Lakehouse expires',
      value: profile.timestamps.lakehouse_expires_at ?? 'not set',
    },
    {
      label: 'Data plane',
      value: linkedUrl(profile.endpoints.data_plane ?? 'default'),
    },
    {
      label: 'Control plane',
      value: linkedUrl(profile.endpoints.control_plane ?? 'default'),
    },
    { label: 'Config file', value: [span(profile.config_file, 'accent')] },
  ];
}

export function buildProfileInspectView(
  profile: ProfileInspect
): DisplayDocument {
  if (isFromEnvProfile(profile.name)) {
    return document(
      section(
        text([
          `${TERMINAL_INDENT}Configuration set from environment variables`,
        ]),
        rows(profileInspectRows(profile))
      )
    );
  }
  return document(section(rows(profileInspectRows(profile))));
}

function profileInspectNextSteps(
  profile: ProfileInspect,
  interactive: boolean
): string[] {
  if (profile.status === 'configured') return [];
  if (interactive) return ['Run: altertable profile configure'];

  const nextSteps: string[] = [];
  if (profile.auth.management === 'none') {
    nextSteps.push(
      `Run: printf '%s' "$KEY" | altertable profile configure --api-key-stdin --env <name>`
    );
  }
  if (profile.auth.lakehouse === 'none') {
    nextSteps.push(
      `Run: printf '%s' "$PASSWORD" | altertable profile configure --user <username> --password-stdin`
    );
  }
  return nextSteps;
}

export function buildProfileInspectResultView(
  profile: ProfileInspect,
  interactive: boolean
): DisplayDocument {
  const nextSteps = profileInspectNextSteps(profile, interactive);
  return document(
    ...buildProfileInspectView(profile).sections,
    ...(nextSteps.length > 0
      ? [section(text(['Next steps:', ...nextSteps]))]
      : [])
  );
}

export function profileInspectToJson(
  profile: ProfileInspect
): Record<string, unknown> {
  return { profile, next_steps: profileInspectNextSteps(profile, false) };
}

function formatProfilePrincipal(profile: ProfileInspect): string {
  if (profile.principal.email) {
    return profile.principal.name
      ? `${profile.principal.name} <${profile.principal.email}>`
      : profile.principal.email;
  }
  if (profile.principal.slug) {
    return profile.principal.name
      ? `${profile.principal.name} (${profile.principal.slug})`
      : profile.principal.slug;
  }
  return profile.principal.name ?? 'not set';
}

export function buildProfileListView(
  profiles: readonly ProfileSummary[]
): DisplayDocument {
  return document(
    section(
      table({
        rows: profiles,
        columns: [
          {
            header: PROFILE_NAME_HEADER,
            cell: profile => [
              span(
                `${profile.active ? ACTIVE_PROFILE_MARK : INACTIVE_PROFILE_MARK} ${profile.name}`,
                'strong'
              ),
            ],
          },
          {
            header: 'ORG',
            cell: profile => [span(profile.organization ?? '', 'muted')],
          },
          {
            header: 'PRINCIPAL',
            cell: profile => [span(profile.principal ?? '', 'muted')],
          },
          {
            header: 'ENV',
            cell: profile => [span(profile.management_env ?? '', 'muted')],
          },
          {
            header: 'MGMT',
            cell: profile => [span(profile.management_auth, 'string')],
          },
          {
            header: 'LAKEHOUSE',
            cell: profile => [span(profile.lakehouse_auth, 'string')],
          },
          {
            header: 'OAUTH EXPIRES',
            cell: profile => [span(profile.oauth_expires_at ?? '', 'muted')],
          },
          {
            header: 'STATUS',
            cell: profile => [span(profile.status, 'accent')],
          },
          {
            header: 'DATA PLANE',
            cell: profile => linkedUrl(profile.data_plane ?? ''),
          },
        ],
        emptyMessage: 'No profiles configured.',
      })
    )
  );
}

export function profileSwitchOption(profile: ProfileSummary): SelectOption {
  const details = [
    profile.active && 'active',
    profile.organization && `org: ${profile.organization}`,
    profile.management_env && `env: ${profile.management_env}`,
    profile.principal && `principal: ${profile.principal}`,
    `management: ${profile.management_auth}`,
    `lakehouse: ${profile.lakehouse_auth}`,
  ].filter(Boolean);
  return {
    value: profile.name,
    label: `${profile.name} (${details.join(', ')})`,
  };
}

export type ProfileStatusResult = {
  profile: ProfileInspect;
  verification: ConfigureVerifyResult;
};

function verificationPlaneLabel(plane: ConfigureAuthPlane): string {
  return plane === 'management' ? 'Management:' : 'Lakehouse:';
}

function verificationSummary(result: ConfigureVerifyResult): string {
  if (result.configured.length === 0) {
    return 'no credentials configured';
  }
  if (result.errors.length === 0) {
    return 'verified';
  }
  return `failed (${result.errors.map(error => error.plane).join(', ')})`;
}

function verificationRows(result: ConfigureVerifyResult): DisplayRow[] {
  const summary: DisplayRow = {
    label: 'Verification:',
    value: verificationSummary(result),
  };
  const planes: DisplayRow[] = result.configured.map(plane => ({
    label: verificationPlaneLabel(plane),
    value: result.verified[plane] ? 'verified' : 'failed',
    level: 1,
  }));
  return [summary, ...planes];
}

export function buildProfileStatusView(
  result: ProfileStatusResult
): DisplayDocument {
  const errors = result.verification.errors.map(
    error =>
      `  ${error.plane}: ${error.message}\n  ${formatConfigureVerifyRemediation(error.plane, result.verification.profile)}`
  );
  return document(
    ...buildProfileInspectView(result.profile).sections,
    section(
      rows(verificationRows(result.verification)),
      ...(errors.length > 0 ? [text(errors)] : [])
    )
  );
}

export function profileStatusToJson(
  result: ProfileStatusResult
): Record<string, unknown> {
  return {
    profile: result.profile,
    verification: {
      configured: result.verification.configured,
      verified: result.verification.verified,
      errors: result.verification.errors,
    },
  };
}
