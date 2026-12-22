import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { configDir, writeConfigFileAtomically } from '@/lib/config-files.ts';
import { configGetGlobal } from '@/lib/config.ts';
import { readEnv } from '@/lib/env.ts';
import { errorMessage } from '@/lib/errors.ts';
import { isRecord } from '@/lib/object.ts';
import { type CliContext, getOutputSink, isJsonOutput } from '@/lib/runtime.ts';
import { recommendedInstallCommand } from '@/lib/update/install.ts';
import {
  fetchLatestRelease,
  type RequestOptions,
  type UpdateSource,
} from '@/lib/update/releases.ts';
import { compareVersions } from '@/lib/update/version.ts';
import { span } from '@/ui/document.ts';
import { renderDisplayText } from '@/ui/terminal/styles.ts';
import { VERSION } from '@/version.ts';

export type UpdateCheckResult = {
  current_version: string;
  latest_version: string;
  update_available: boolean;
  source: UpdateSource;
  release_url: string;
  checked_at: string;
  install_command: string;
};

export async function checkForUpdate(
  options: RequestOptions = {}
): Promise<UpdateCheckResult> {
  const release = await fetchLatestRelease(options);
  const checkedAt = new Date().toISOString();
  tryWriteUpdateState({
    last_checked_at: checkedAt,
    latest_version: release.version,
  });
  return {
    current_version: VERSION,
    latest_version: release.version,
    update_available: compareVersions(release.version, VERSION) > 0,
    source: release.source,
    release_url: release.releaseUrl,
    checked_at: checkedAt,
    install_command: recommendedInstallCommand(release.version),
  };
}

const AUTOMATIC_CHECK_TIMEOUT_MS = 900;

type UpdateNoticeOptions = RequestOptions & {
  context: CliContext;
  commandName?: string;
  now?: Date;
  stderrIsTTY?: boolean;
};

/** Tells people on a terminal about a newer release, looking it up when due. */
export async function maybeShowUpdateNotice({
  now = new Date(),
  timeoutMs = AUTOMATIC_CHECK_TIMEOUT_MS,
  ...options
}: UpdateNoticeOptions): Promise<void> {
  try {
    if (!allowsUpdateNotice(options)) return;

    const state = readUpdateState();
    let latestVersion = state.latest_version;
    if (isCheckDue(state, now)) {
      try {
        const result = await checkForUpdate({
          fetchImpl: options.fetchImpl,
          timeoutMs,
        });
        latestVersion = result.latest_version;
      } catch (error) {
        tryWriteUpdateState({
          ...state,
          last_checked_at: now.toISOString(),
          last_error: errorMessage(error),
        });
      }
    }
    if (latestVersion && compareVersions(latestVersion, VERSION) > 0) {
      writeUpdateNotice(latestVersion);
    }
  } catch {
    // Automatic update notices must never interrupt the command being run.
  }
}

const COMMANDS_WITHOUT_NOTICE = new Set([
  'completion',
  'doctor',
  'update',
  'upgrade',
]);

function allowsUpdateNotice({
  context,
  commandName,
  stderrIsTTY = process.stderr.isTTY,
}: UpdateNoticeOptions): boolean {
  return (
    stderrIsTTY &&
    !isJsonOutput(context) &&
    !context.debug &&
    commandName !== undefined &&
    !COMMANDS_WITHOUT_NOTICE.has(commandName) &&
    !readEnv('CI') &&
    !readEnv('TEST') &&
    !readEnv('ALTERTABLE_NO_UPDATE_CHECK') &&
    !['0', 'false', 'never'].includes(
      readEnv('ALTERTABLE_UPDATE_CHECK') ?? ''
    ) &&
    configGetGlobal('update_check_interval') !== 'never'
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;

function isCheckDue(state: UpdateState, now: Date): boolean {
  const lastChecked = Date.parse(state.last_checked_at ?? '');
  const interval =
    configGetGlobal('update_check_interval') === 'weekly' ? 7 * DAY_MS : DAY_MS;
  return Number.isNaN(lastChecked) || now.getTime() - lastChecked >= interval;
}

function writeUpdateNotice(latestVersion: string): void {
  getOutputSink().writeMetadata([
    '',
    renderDisplayText([
      span(
        `Update available: Altertable CLI ${latestVersion} (current ${VERSION}).`,
        'subtle'
      ),
    ]),
    renderDisplayText([
      span(
        `Run ${recommendedInstallCommand(latestVersion)} to install it.`,
        'subtle'
      ),
    ]),
  ]);
}

type UpdateState = {
  last_checked_at?: string;
  latest_version?: string;
  last_error?: string;
};

function updateStateFile(): string {
  return join(configDir(), 'update-state.json');
}

function readUpdateState(): UpdateState {
  try {
    const state: unknown = JSON.parse(readFileSync(updateStateFile(), 'utf8'));
    return isRecord(state) ? state : {};
  } catch {
    return {}; // A missing or corrupt cache only means checking again.
  }
}

function tryWriteUpdateState(state: UpdateState): void {
  try {
    mkdirSync(configDir(), { recursive: true });
    writeConfigFileAtomically(
      updateStateFile(),
      `${JSON.stringify(state, null, 2)}\n`,
      'write'
    );
  } catch {
    // The cache is best effort and must not fail the user's command.
  }
}
