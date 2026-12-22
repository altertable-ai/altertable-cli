import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { copyProcessEnv, readEnv, readEnvFrom } from '@/lib/env.ts';
import { CliError, errorMessage } from '@/lib/errors.ts';
import { resolveProcessExecutablePath } from '@/lib/update/executable-path.ts';
import {
  downloadAsset,
  fetchGitHubBinaryRelease,
  METADATA_TIMEOUT_MS,
  type GitHubBinaryRelease,
  type RequestOptions,
} from '@/lib/update/releases.ts';
import {
  compareVersions,
  isValidVersion,
  normalizeVersion,
} from '@/lib/update/version.ts';
import { CLI_PACKAGE_METADATA } from '@/package-metadata.ts';
import { RELEASE_CHECKSUMS_ASSET } from '@/release-manifest.ts';

type CurrentInstallation = {
  kind: 'native-binary' | 'package-manager' | 'source' | 'unknown';
  executablePath: string;
};

export type UpdateInstallResult = {
  installed_version: string;
  verified_version: string;
  method: 'github-binary' | 'package-manager';
  command?: string;
  manager?: InstallManager;
  target_path?: string;
};

type InstallOptions = RequestOptions & {
  /** Timeout for the whole release binary download, body included. */
  downloadTimeoutMs?: number;
  platform?: string;
  spawnImpl?: typeof spawnSync;
  stdio?: 'inherit' | 'pipe';
  /** Runs once the new version answers, with the command that reaches it. */
  onVerified?: (command: string) => Promise<void>;
  installation?: CurrentInstallation;
};

/** Replaces this installation with `version` and checks that it runs. */
export async function installCliUpdate(
  version: string,
  options: InstallOptions = {}
): Promise<UpdateInstallResult> {
  const installation = options.installation ?? detectCurrentInstallation();
  const configuredMethod = readEnv('ALTERTABLE_UPDATE_INSTALL_METHOD');
  const isNative = installation.kind === 'native-binary';
  const useBinary =
    configuredMethod === 'github-binary' ||
    (configuredMethod !== 'package-manager' && isNative);
  if (!useBinary) {
    return installPackageManagerRelease(version, installation, options);
  }
  if (!isNative) {
    throw new CliError(
      'Self-update is only supported for native release binaries.',
      {
        details:
          'Install the published package with your package manager, or use a native release binary.',
      }
    );
  }
  return installGitHubBinaryRelease(
    version,
    installation.executablePath,
    options
  );
}

export function recommendedInstallCommand(
  version: string,
  installation: CurrentInstallation = detectCurrentInstallation()
): string {
  return installation.kind === 'package-manager'
    ? createInstallPlan(version).display
    : 'altertable update';
}

export function detectCurrentInstallation(
  current: { execPath?: string; argv?: readonly string[] } = {}
): CurrentInstallation {
  const executablePath = resolveProcessExecutablePath({
    execPath: current.execPath,
    path: readEnv('PATH'),
  });
  const executable = basename(executablePath);
  const script = (current.argv ?? process.argv)[1] ?? '';

  if (script.endsWith('.ts')) return { kind: 'source', executablePath };
  if (script.endsWith('.js')) {
    return { kind: 'package-manager', executablePath };
  }
  if (executable === 'altertable' || executable.startsWith('altertable-')) {
    return { kind: 'native-binary', executablePath };
  }
  if (executable === 'bun' || executable.startsWith('bun-')) {
    return { kind: 'source', executablePath };
  }
  return { kind: 'unknown', executablePath };
}

async function installGitHubBinaryRelease(
  version: string,
  targetPath: string,
  options: InstallOptions
): Promise<UpdateInstallResult> {
  const release = await fetchGitHubBinaryRelease(version, options);
  const binary = await downloadVerifiedBinary(release, options);
  // Beside the target, so the final rename replaces it atomically.
  const downloadPath = join(
    dirname(targetPath),
    `.altertable-download-${randomBytes(8).toString('hex')}`
  );
  try {
    writeExecutable(downloadPath, binary);
    const verifiedVersion = verifyInstalledCliVersion(
      release.version,
      downloadPath,
      'Downloaded Altertable CLI',
      options.spawnImpl
    );
    replaceBinary(downloadPath, targetPath);
    await options.onVerified?.(targetPath);
    return {
      installed_version: release.version,
      verified_version: verifiedVersion,
      method: 'github-binary',
      target_path: targetPath,
    };
  } finally {
    rmSync(downloadPath, { force: true });
  }
}

async function downloadVerifiedBinary(
  release: GitHubBinaryRelease,
  {
    fetchImpl,
    timeoutMs = METADATA_TIMEOUT_MS,
    downloadTimeoutMs,
  }: InstallOptions
): Promise<Uint8Array> {
  // Checksums come first: they are tiny, and without them the binary is useless.
  const checksums = await downloadAsset(
    release.checksumsDownloadUrl,
    RELEASE_CHECKSUMS_ASSET,
    { timeoutMs, fetchImpl }
  );
  const expectedHash = findChecksum(
    new TextDecoder().decode(checksums),
    release.assetName
  );
  if (!expectedHash) {
    throw new CliError(`Checksum file did not include ${release.assetName}.`);
  }
  const binary = await downloadAsset(
    release.assetDownloadUrl,
    release.assetName,
    { timeoutMs: downloadTimeoutMs, fetchImpl }
  );
  if (createHash('sha256').update(binary).digest('hex') !== expectedHash) {
    throw new CliError(
      `Checksum verification failed for ${release.assetName}.`
    );
  }
  return binary;
}

/** Reads `<sha256>  <name>` lines as written by `sha256sum`. */
function findChecksum(checksums: string, name: string): string | undefined {
  for (const line of checksums.split('\n')) {
    const match = /^([a-f0-9]{64})\s+\*?(.+)$/i.exec(line.trim());
    if (match?.[2] === name) return match[1]?.toLowerCase();
  }
  return undefined;
}

function writeExecutable(path: string, content: Uint8Array): void {
  try {
    writeFileSync(path, content);
    chmodSync(path, 0o755); // Unlike the write mode, not narrowed by the umask.
  } catch (cause) {
    throw new CliError(
      `Unable to install GitHub release binary: ${errorMessage(cause)}`,
      { cause }
    );
  }
}

function replaceBinary(replacementPath: string, targetPath: string): void {
  try {
    renameSync(replacementPath, targetPath);
  } catch (cause) {
    throw new CliError('Unable to replace the Altertable CLI binary.', {
      cause,
      details: `Binary path: ${targetPath}`,
    });
  }
}

async function installPackageManagerRelease(
  version: string,
  installation: CurrentInstallation,
  options: InstallOptions
): Promise<UpdateInstallResult> {
  const plan = createInstallPlan(version);
  const spawnImpl = options.spawnImpl ?? spawnSync;
  const result = spawnImpl(plan.manager, plan.args, {
    stdio: options.stdio ?? 'inherit',
    encoding: 'utf8',
  });
  if (result.error) {
    throw new CliError(`Unable to run ${plan.manager}.`, {
      cause: result.error,
    });
  }
  if (result.signal) {
    throw new CliError(`Update command was interrupted by ${result.signal}.`);
  }
  if (result.status !== 0) {
    throw new CliError(
      `Update command failed with exit code ${result.status ?? 1}.`,
      { details: result.stderr?.trim() || undefined }
    );
  }

  // A source checkout may put its own `altertable` first on PATH.
  const command =
    installation.kind === 'source'
      ? globalCliPath(plan.manager, spawnImpl)
      : 'altertable';
  const verifiedVersion = verifyInstalledCliVersion(
    version,
    command,
    'Installed Altertable CLI',
    spawnImpl
  );
  await options.onVerified?.(command);
  return {
    installed_version: normalizeVersion(version),
    verified_version: verifiedVersion,
    method: 'package-manager',
    manager: plan.manager,
    command: plan.display,
  };
}

const PACKAGE_MANAGERS = {
  bun: { install: ['install', '-g'], globalBin: ['pm', 'bin', '-g'] },
  npm: { install: ['install', '-g'], globalBin: ['prefix', '-g'] },
  pnpm: { install: ['add', '-g'], globalBin: ['bin', '-g'] },
  yarn: { install: ['global', 'add'], globalBin: ['global', 'bin'] },
} as const;

type InstallManager = keyof typeof PACKAGE_MANAGERS;

type InstallPlan = {
  manager: InstallManager;
  args: string[];
  display: string;
};

export function createInstallPlan(
  version: string,
  manager: InstallManager = detectInstallManager()
): InstallPlan {
  const args = [
    ...PACKAGE_MANAGERS[manager].install,
    `${CLI_PACKAGE_METADATA.name}@${normalizeVersion(version)}`,
  ];
  return { manager, args, display: [manager, ...args].join(' ') };
}

export function detectInstallManager(
  env: NodeJS.ProcessEnv = copyProcessEnv()
): InstallManager {
  const override = readEnvFrom(env, 'ALTERTABLE_UPDATE_INSTALLER');
  if (override) return override;

  const userAgent = readEnvFrom(env, 'npm_config_user_agent') ?? '';
  for (const manager of ['bun', 'pnpm', 'yarn', 'npm'] as const) {
    if (userAgent.startsWith(`${manager}/`)) return manager;
  }
  return readEnvFrom(env, 'BUN_INSTALL') ? 'bun' : 'npm';
}

function globalCliPath(
  manager: InstallManager,
  spawnImpl: typeof spawnSync
): string {
  const result = spawnImpl(manager, PACKAGE_MANAGERS[manager].globalBin, {
    encoding: 'utf8',
  });
  if (result.error) {
    throw new CliError(
      `Unable to locate the ${manager} global binary directory.`,
      { cause: result.error }
    );
  }
  if (result.status !== 0) {
    throw new CliError(
      `${manager} global binary directory lookup failed with exit code ${result.status ?? 1}.`
    );
  }
  const directory = result.stdout.trim();
  if (!directory) {
    throw new CliError(
      `${manager} did not report its global binary directory.`
    );
  }
  if (process.platform === 'win32') return join(directory, 'altertable.cmd');
  // npm reports its prefix, which keeps executables in `bin` except on Windows.
  return manager === 'npm'
    ? join(directory, 'bin', 'altertable')
    : join(directory, 'altertable');
}

function verifyInstalledCliVersion(
  expectedVersion: string,
  command: string,
  description: string,
  spawnImpl: typeof spawnSync = spawnSync
): string {
  const result: SpawnSyncReturns<string> = spawnImpl(command, ['--version'], {
    encoding: 'utf8',
  });
  if (result.error) {
    throw new CliError(
      `Unable to verify ${description.toLowerCase()} version.`,
      { cause: result.error }
    );
  }
  if (result.status !== 0) {
    throw new CliError(
      `${description} version check failed with exit code ${result.status ?? 1}.`
    );
  }
  const installedVersion = normalizeVersion(result.stdout);
  if (
    !isValidVersion(installedVersion) ||
    compareVersions(installedVersion, expectedVersion) !== 0
  ) {
    throw new CliError(
      `${description} version is ${installedVersion || 'unknown'}, expected ${normalizeVersion(expectedVersion)}.`
    );
  }
  return installedVersion;
}
