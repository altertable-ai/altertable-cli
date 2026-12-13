import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';

import { buildMainCommand } from '@/cli.ts';
import {
  executeUpdateCommand,
  type UpdateCommandDependencies,
  createUpdateCommand,
} from '@/commands/update/index.ts';
import {
  executeCommand,
  resolveCommandSelection,
} from '@/lib/command-parser.ts';
import { configFile, kvSet } from '@/lib/config.ts';
import {
  ConfigurationError,
  EXIT_NETWORK,
  NetworkError,
  TimeoutError,
} from '@/lib/errors.ts';
import { resolveProcessExecutablePath } from '@/lib/executable-path.ts';
import { createCliRuntime } from '@/lib/runtime.ts';
import { UpdaterConfig } from '@/lib/updater-config.ts';
import {
  checkForUpdate,
  compareVersions,
  createInstallPlan,
  detectCurrentInstallation,
  detectInstallManager,
  detectReleasePlatform,
  fetchGitHubBinaryRelease,
  fetchLatestRelease,
  getUpdateCheckInterval,
  installCliUpdate,
  installGitHubBinaryRelease,
  maybeShowUpdateNotice,
  packageReleaseUrl,
  parseChecksums,
  readUpdateState,
  recommendedInstallCommand,
  releaseAssetName,
  releaseUrlForSource,
  resolveUpdateSource,
  shouldRunAutomaticUpdateCheck,
  verifySha256,
} from '@/lib/updater.ts';
import { CLI_PACKAGE_METADATA } from '@/package-metadata.ts';
import { runWithCliRuntime } from '@/test-utils/runtime.ts';
import { VERSION } from '@/version.ts';

let testHome = '';
const packageJsonPath = resolve(import.meta.dir, '../../package.json');
const UPDATE_TEST_VERSION = `${Number(VERSION.split('.')[0]) + 1}.0.0`;
const LINUX_X64_ASSET = 'altertable-linux-x64';
const LINUX_X64_DOWNLOAD_URL = `https://download.example/${LINUX_X64_ASSET}`;
const CHECKSUMS_DOWNLOAD_URL = 'https://download.example/checksums.txt';

type CapturedCommandOutput = {
  stdout: string[];
  stderr: string[];
};

beforeEach(() => {
  testHome = mkdtempSync(join(tmpdir(), 'altertable-updater-test-'));
  process.env.ALTERTABLE_CONFIG_HOME = testHome;
});

afterEach(() => {
  rmSync(testHome, { recursive: true, force: true });
  delete process.env.ALTERTABLE_CONFIG_HOME;
  delete process.env.ALTERTABLE_UPDATE_REGISTRY_URL;
  delete process.env.ALTERTABLE_UPDATE_GITHUB_REPO;
  delete process.env.ALTERTABLE_NO_UPDATE_CHECK;
  delete process.env.ALTERTABLE_UPDATE_CHECK;
  delete process.env.ALTERTABLE_UPDATE_INSTALLER;
  delete process.env.ALTERTABLE_UPDATE_INSTALL_METHOD;
  delete process.env.CI;
  delete process.env.TEST;
});

function jsonFetch(data: unknown): typeof fetch {
  return (async () =>
    new Response(JSON.stringify(data), {
      status: 200,
    })) as unknown as typeof fetch;
}

function fetchInputUrl(input: string | URL | Request): string {
  return input instanceof Request ? input.url : input.toString();
}

function sha256(bytes: string | Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function githubReleaseMetadata(
  version = UPDATE_TEST_VERSION
): Record<string, unknown> {
  return {
    tag_name: `v${version}`,
    html_url: `https://github.com/altertable-ai/altertable-cli/releases/tag/v${version}`,
    assets: [
      {
        name: LINUX_X64_ASSET,
        browser_download_url: LINUX_X64_DOWNLOAD_URL,
      },
      {
        name: UpdaterConfig.checksumsAssetName,
        browser_download_url: CHECKSUMS_DOWNLOAD_URL,
      },
    ],
  };
}

function githubBinaryFetch(options: {
  binary: string;
  checksum: string;
  version?: string;
  binaryDelayMs?: number;
  binaryError?: unknown;
}): typeof fetch {
  const version = options.version ?? UPDATE_TEST_VERSION;
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const requestedUrl = fetchInputUrl(url);
    if (
      requestedUrl === LINUX_X64_DOWNLOAD_URL &&
      (options.binaryDelayMs !== undefined || options.binaryError !== undefined)
    ) {
      const signal = init?.signal ?? undefined;
      const body = new ReadableStream<Uint8Array>({
        async start(controller) {
          await new Promise(done =>
            setTimeout(done, options.binaryDelayMs ?? 0)
          );
          if (options.binaryError !== undefined) {
            controller.error(options.binaryError);
          } else if (signal?.aborted) {
            controller.error(signal.reason);
          } else {
            controller.enqueue(new TextEncoder().encode(options.binary));
            controller.close();
          }
        },
      });
      return new Response(body, { status: 200 });
    }
    if (requestedUrl.includes(`/releases/tags/v${version}`)) {
      return new Response(JSON.stringify(githubReleaseMetadata(version)), {
        status: 200,
      });
    }
    if (requestedUrl === LINUX_X64_DOWNLOAD_URL) {
      return new Response(options.binary, { status: 200 });
    }
    if (requestedUrl === CHECKSUMS_DOWNLOAD_URL) {
      return new Response(`${options.checksum}  ${LINUX_X64_ASSET}\n`, {
        status: 200,
      });
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
}

async function runUpdateCommand(
  rawArgs: string[]
): Promise<CapturedCommandOutput> {
  const output: CapturedCommandOutput = { stdout: [], stderr: [] };
  const runtime = createCliRuntime({ debug: false, json: false, agent: false });
  runtime.output.writeHuman = text => {
    output.stdout.push(text);
  };
  runtime.output.writeMetadata = lines => {
    output.stderr.push(...lines);
  };

  await runWithCliRuntime(runtime, async () => {
    await executeCommand(buildMainCommand(), rawArgs);
  });

  return output;
}

async function readPackageJson(): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(packageJsonPath, 'utf8')) as Record<
    string,
    unknown
  >;
}

function repositorySlugFromPackageJson(data: Record<string, unknown>): string {
  const repository = data.repository;
  if (
    typeof repository !== 'object' ||
    repository === null ||
    !('url' in repository)
  ) {
    return '';
  }
  const url = (repository as Record<string, unknown>).url;
  if (typeof url !== 'string') {
    return '';
  }
  return url
    .replace(/^git\+/, '')
    .replace(/^https:\/\/github\.com\//, '')
    .replace(/\.git$/, '');
}

describe('package metadata', () => {
  test('keeps updater package identity aligned with package.json', async () => {
    const packageJson = await readPackageJson();

    expect(packageJson.name).toBe(CLI_PACKAGE_METADATA.name);
    expect(repositorySlugFromPackageJson(packageJson)).toBe(
      CLI_PACKAGE_METADATA.repositorySlug
    );
    expect(UpdaterConfig.packageName).toBe(CLI_PACKAGE_METADATA.name);
    expect(UpdaterConfig.githubRepo).toBe(CLI_PACKAGE_METADATA.repositorySlug);
  });
});

describe('version comparison', () => {
  test('orders stable and prerelease versions', () => {
    expect(compareVersions('1.2.0', '1.1.9')).toBe(1);
    expect(compareVersions('v1.2.0', '1.2.0')).toBe(0);
    expect(compareVersions('1.2.0', '1.2.0-beta.1')).toBe(1);
    expect(compareVersions('1.2.0-beta.2', '1.2.0-beta.10')).toBe(-1);
  });
});

describe('release discovery', () => {
  test('builds package URLs and install specs from updater config', () => {
    expect(packageReleaseUrl(`v${UPDATE_TEST_VERSION}`)).toBe(
      `${UpdaterConfig.sources.npm.packageBaseUrl}/${encodeURIComponent(
        UpdaterConfig.packageName
      )}/v/${UPDATE_TEST_VERSION}`
    );
    expect(createInstallPlan(UPDATE_TEST_VERSION, 'npm').display).toBe(
      `npm install -g ${UpdaterConfig.packageName}@${UPDATE_TEST_VERSION}`
    );
  });

  test('builds source-aware release URLs for explicit target versions', () => {
    expect(releaseUrlForSource('npm', `v${UPDATE_TEST_VERSION}`)).toBe(
      `${UpdaterConfig.sources.npm.packageBaseUrl}/${encodeURIComponent(
        UpdaterConfig.packageName
      )}/v/${UPDATE_TEST_VERSION}`
    );
    expect(releaseUrlForSource('github', `v${UPDATE_TEST_VERSION}`)).toBe(
      `${UpdaterConfig.sources.github.webBaseUrl}/${UpdaterConfig.githubRepo}/releases/tag/v${UPDATE_TEST_VERSION}`
    );
  });

  test('builds release metadata URLs from configured bases', async () => {
    const requestedUrls: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      requestedUrls.push(fetchInputUrl(url));
      return new Response(JSON.stringify({ version: UPDATE_TEST_VERSION }), {
        status: 200,
      });
    }) as typeof fetch;

    process.env.ALTERTABLE_UPDATE_REGISTRY_URL =
      'https://registry.example.test/custom/';
    await fetchLatestRelease({ source: 'npm', fetchImpl });

    expect(requestedUrls[0]).toBe(
      `https://registry.example.test/custom/${encodeURIComponent(
        UpdaterConfig.packageName
      )}/latest`
    );
  });

  test('builds GitHub release URL from configured repository', async () => {
    const requestedUrls: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      requestedUrls.push(fetchInputUrl(url));
      return new Response(
        JSON.stringify({ tag_name: `v${UPDATE_TEST_VERSION}` }),
        {
          status: 200,
        }
      );
    }) as typeof fetch;

    process.env.ALTERTABLE_UPDATE_GITHUB_REPO = 'example/custom-cli';
    const release = await fetchLatestRelease({ source: 'github', fetchImpl });

    expect(requestedUrls[0]).toBe(
      `${UpdaterConfig.sources.github.apiBaseUrl}/example/custom-cli/releases/latest`
    );
    expect(release.releaseUrl).toBe(
      `${UpdaterConfig.sources.github.webBaseUrl}/${UpdaterConfig.githubRepo}/releases`
    );
  });

  test('reads npm latest metadata', async () => {
    const release = await fetchLatestRelease({
      source: 'npm',
      fetchImpl: jsonFetch({ version: UPDATE_TEST_VERSION }),
    });

    expect(release).toEqual({
      version: UPDATE_TEST_VERSION,
      source: 'npm',
      releaseUrl: `https://www.npmjs.com/package/%40altertable%2Fcli/v/${UPDATE_TEST_VERSION}`,
    });
  });

  test('reads GitHub latest release metadata', async () => {
    const release = await fetchLatestRelease({
      source: 'github',
      fetchImpl: jsonFetch(githubReleaseMetadata()),
    });

    expect(release.version).toBe(UPDATE_TEST_VERSION);
    expect(release.source).toBe('github');
    expect(release.releaseUrl).toContain(
      `releases/tag/v${UPDATE_TEST_VERSION}`
    );
  });

  test('explains missing npm release metadata', async () => {
    try {
      await fetchLatestRelease({
        source: 'npm',
        fetchImpl: (async () =>
          new Response('missing', { status: 404 })) as unknown as typeof fetch,
      });
      throw new Error('Expected missing npm metadata to fail.');
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe(
        `No published npm release found for ${UpdaterConfig.packageName}.`
      );
      expect((error as { details?: string }).details).toContain(
        'Try GitHub releases instead: altertable update --source github'
      );
      expect((error as { details?: string }).details).toContain(
        'If you are running from a source checkout, update it with git pull.'
      );
    }
  });

  test('explains missing GitHub release metadata', async () => {
    try {
      await fetchLatestRelease({
        source: 'github',
        fetchImpl: (async () =>
          new Response('missing', { status: 404 })) as unknown as typeof fetch,
      });
      throw new Error('Expected missing GitHub metadata to fail.');
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe(
        'No GitHub release metadata found for latest.'
      );
      expect((error as { details?: string }).details).toContain(
        'Open releases:'
      );
    }
  });

  test('checkForUpdate writes cached state', async () => {
    const result = await checkForUpdate({
      source: 'npm',
      fetchImpl: jsonFetch({ version: UPDATE_TEST_VERSION }),
    });

    expect(result.update_available).toBe(true);
    expect(readUpdateState().latest_version).toBe(UPDATE_TEST_VERSION);
  });
});

describe('binary self-update', () => {
  test('detects supported release platforms', () => {
    expect(detectReleasePlatform('darwin', 'arm64')).toBe('darwin-arm64');
    expect(detectReleasePlatform('darwin', 'x64')).toBe('darwin-x64');
    expect(detectReleasePlatform('linux', 'arm64')).toBe('linux-arm64');
    expect(detectReleasePlatform('linux', 'x64')).toBe('linux-x64');
    expect(() => detectReleasePlatform('win32', 'x64')).toThrow(
      'Unsupported self-update platform'
    );
  });

  test('detects installation origin', () => {
    expect(
      detectCurrentInstallation({
        execPath: '/opt/homebrew/bin/bun',
        argv: ['bun', '/repo/cli/src/cli.ts'],
      }).kind
    ).toBe('source');
    expect(
      detectCurrentInstallation({
        execPath: '/usr/local/bin/bun',
        argv: [
          'bun',
          '/usr/local/lib/node_modules/@altertable/cli/dist/cli.js',
        ],
      }).kind
    ).toBe('package-manager');
    expect(
      detectCurrentInstallation({
        execPath: '/usr/local/bin/altertable',
        argv: ['/usr/local/bin/altertable'],
      }).kind
    ).toBe('native-binary');
  });

  test('resolves relative compiled executable paths from the original invocation', () => {
    const executable = join(testHome, 'bin', 'altertable');
    mkdirSync(join(testHome, 'bin'), { recursive: true });
    writeFileSync(executable, 'binary', { mode: 0o755 });

    expect(
      resolveProcessExecutablePath({
        execPath: 'altertable',
        argv0: executable,
        cwd: join(testHome, 'elsewhere'),
        path: '',
      })
    ).toBe(realpathSync(executable));
  });

  test('resolves bare compiled executable names from PATH', () => {
    const binDirectory = join(testHome, 'bin');
    const executable = join(binDirectory, 'altertable');
    mkdirSync(binDirectory, { recursive: true });
    writeFileSync(executable, 'binary', { mode: 0o755 });

    expect(
      resolveProcessExecutablePath({
        execPath: 'altertable',
        argv0: 'altertable',
        cwd: join(testHome, 'elsewhere'),
        path: binDirectory,
      })
    ).toBe(realpathSync(executable));
  });

  test('skips non-executable PATH entries', () => {
    const directoryEntryBin = join(testHome, 'directory-entry-bin');
    const nonExecutableBin = join(testHome, 'non-executable-bin');
    const validBinDirectory = join(testHome, 'valid-bin');
    const directoryEntry = join(directoryEntryBin, 'altertable');
    const nonExecutable = join(nonExecutableBin, 'altertable');
    const executable = join(validBinDirectory, 'altertable');
    mkdirSync(directoryEntry, { recursive: true });
    mkdirSync(nonExecutableBin, { recursive: true });
    mkdirSync(validBinDirectory, { recursive: true });
    writeFileSync(nonExecutable, 'binary', { mode: 0o644 });
    writeFileSync(executable, 'binary', { mode: 0o755 });

    expect(
      resolveProcessExecutablePath({
        execPath: 'altertable',
        argv0: 'altertable',
        cwd: join(testHome, 'elsewhere'),
        path: [directoryEntryBin, nonExecutableBin, validBinDirectory].join(
          delimiter
        ),
      })
    ).toBe(realpathSync(executable));
  });

  test('recommends install commands from installation origin', () => {
    process.env.ALTERTABLE_UPDATE_INSTALLER = 'npm';
    expect(
      recommendedInstallCommand(UPDATE_TEST_VERSION, {
        kind: 'native-binary',
        executablePath: '/usr/local/bin/altertable',
      })
    ).toBe('altertable update');
    expect(
      recommendedInstallCommand(UPDATE_TEST_VERSION, {
        kind: 'package-manager',
        executablePath:
          '/usr/local/lib/node_modules/@altertable/cli/dist/cli.js',
      })
    ).toBe(
      `npm install -g ${UpdaterConfig.packageName}@${UPDATE_TEST_VERSION}`
    );
    expect(
      recommendedInstallCommand(UPDATE_TEST_VERSION, {
        kind: 'source',
        executablePath: '/repo/cli/src/cli.ts',
      })
    ).toBe('altertable update');
    expect(
      recommendedInstallCommand(UPDATE_TEST_VERSION, {
        kind: 'unknown',
        executablePath: '/custom/altertable',
      })
    ).toBe('altertable update');
  });

  test('parses and verifies SHA-256 checksums', () => {
    const filePath = join(testHome, 'asset');
    writeFileSync(filePath, 'release-binary');
    const hash = sha256('release-binary');

    expect(
      parseChecksums(`${hash}  altertable-linux-x64\n`).get(
        'altertable-linux-x64'
      )
    ).toBe(hash);
    expect(verifySha256(filePath, hash)).toBe(true);
    expect(verifySha256(filePath, '0'.repeat(64))).toBe(false);
  });

  test('reads GitHub binary release assets', async () => {
    const requestedUrls: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      requestedUrls.push(fetchInputUrl(url));
      return new Response(JSON.stringify(githubReleaseMetadata()), {
        status: 200,
      });
    }) as typeof fetch;

    const release = await fetchGitHubBinaryRelease({
      version: UPDATE_TEST_VERSION,
      platform: 'linux-x64',
      fetchImpl,
    });

    expect(requestedUrls[0]).toContain(
      `/releases/tags/v${UPDATE_TEST_VERSION}`
    );
    expect(release.assetName).toBe(releaseAssetName('linux-x64'));
    expect(release.assetDownloadUrl).toBe(LINUX_X64_DOWNLOAD_URL);
  });

  test('installs a GitHub binary after checksum verification and verifies version', async () => {
    const targetPath = join(testHome, 'altertable');
    const newBinary = `#!/bin/sh\necho ${UPDATE_TEST_VERSION}\n`;
    const hash = sha256(newBinary);
    writeFileSync(targetPath, '#!/bin/sh\necho 1.0.0\n', { mode: 0o755 });

    const verifiedPaths: string[] = [];
    const result = await installGitHubBinaryRelease(UPDATE_TEST_VERSION, {
      async onVerified(command) {
        expect(await readFile(command, 'utf8')).toBe(newBinary);
        verifiedPaths.push(command);
      },
      targetPath,
      platform: 'linux-x64',
      fetchImpl: githubBinaryFetch({ binary: newBinary, checksum: hash }),
    });

    expect(verifiedPaths).toEqual([targetPath]);
    expect(result.method).toBe('github-binary');
    expect(result.verified_version).toBe(UPDATE_TEST_VERSION);
    expect(readFileSync(targetPath, 'utf8')).toBe(newBinary);
  });

  test('downloads a GitHub binary with a longer timeout than metadata requests', async () => {
    const targetPath = join(testHome, 'altertable');
    const newBinary = `#!/bin/sh\necho ${UPDATE_TEST_VERSION}\n`;
    writeFileSync(targetPath, '#!/bin/sh\necho 1.0.0\n', { mode: 0o755 });

    const result = await installGitHubBinaryRelease(UPDATE_TEST_VERSION, {
      targetPath,
      platform: 'linux-x64',
      timeoutMs: 20,
      downloadTimeoutMs: 5_000,
      fetchImpl: githubBinaryFetch({
        binary: newBinary,
        checksum: sha256(newBinary),
        binaryDelayMs: 60,
      }),
    });

    expect(result.verified_version).toBe(UPDATE_TEST_VERSION);
    expect(readFileSync(targetPath, 'utf8')).toBe(newBinary);
  });

  test('reports a GitHub binary download timeout with its cause', async () => {
    const targetPath = join(testHome, 'altertable');
    const originalBinary = '#!/bin/sh\necho 1.0.0\n';
    writeFileSync(targetPath, originalBinary, { mode: 0o755 });

    try {
      await installGitHubBinaryRelease(UPDATE_TEST_VERSION, {
        targetPath,
        platform: 'linux-x64',
        downloadTimeoutMs: 20,
        fetchImpl: githubBinaryFetch({
          binary: 'unused',
          checksum: '0'.repeat(64),
          binaryDelayMs: 60,
        }),
      });
      throw new Error('Expected download to time out.');
    } catch (error) {
      expect(error).toBeInstanceOf(TimeoutError);
      expect((error as TimeoutError).message).toBe(
        `Timed out downloading ${LINUX_X64_ASSET} after 0.02s.`
      );
      expect((error as TimeoutError).exitCode).toBe(EXIT_NETWORK);
    }
    expect(readFileSync(targetPath, 'utf8')).toBe(originalBinary);
  });

  test('reports GitHub binary download network failures with their cause', async () => {
    const targetPath = join(testHome, 'altertable');
    writeFileSync(targetPath, '#!/bin/sh\necho 1.0.0\n', { mode: 0o755 });

    try {
      await installGitHubBinaryRelease(UPDATE_TEST_VERSION, {
        targetPath,
        platform: 'linux-x64',
        fetchImpl: githubBinaryFetch({
          binary: 'unused',
          checksum: '0'.repeat(64),
          binaryError: new Error('connection reset by peer'),
        }),
      });
      throw new Error('Expected download to fail.');
    } catch (error) {
      expect(error).toBeInstanceOf(NetworkError);
      expect((error as NetworkError).message).toBe(
        `Unable to download ${LINUX_X64_ASSET}: connection reset by peer`
      );
    }
  });

  test('rejects GitHub binary install on checksum mismatch without replacing target', async () => {
    const targetPath = join(testHome, 'altertable');
    const originalBinary = '#!/bin/sh\necho 1.0.0\n';
    writeFileSync(targetPath, originalBinary, { mode: 0o755 });

    try {
      await installGitHubBinaryRelease(UPDATE_TEST_VERSION, {
        targetPath,
        platform: 'linux-x64',
        fetchImpl: githubBinaryFetch({
          binary: `#!/bin/sh\necho ${UPDATE_TEST_VERSION}\n`,
          checksum: '0'.repeat(64),
        }),
      });
      throw new Error('Expected checksum verification to fail.');
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain(
        'Checksum verification failed'
      );
    }
    expect(readFileSync(targetPath, 'utf8')).toBe(originalBinary);
  });

  test('verifies a downloaded GitHub binary before replacing the target', async () => {
    const targetPath = join(testHome, 'altertable');
    const originalBinary = '#!/bin/sh\necho 1.0.0\n';
    const unexpectedBinary = '#!/bin/sh\necho 9.9.9\n';
    writeFileSync(targetPath, originalBinary, { mode: 0o755 });

    try {
      await installGitHubBinaryRelease(UPDATE_TEST_VERSION, {
        targetPath,
        platform: 'linux-x64',
        fetchImpl: githubBinaryFetch({
          binary: unexpectedBinary,
          checksum: sha256(unexpectedBinary),
        }),
      });
      throw new Error('Expected downloaded binary verification to fail.');
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain(
        'Downloaded Altertable CLI version is 9.9.9'
      );
    }
    expect(readFileSync(targetPath, 'utf8')).toBe(originalBinary);
  });

  test.each([
    ['bun', ['pm', 'bin', '-g']],
    ['npm', ['prefix', '-g']],
    ['pnpm', ['bin', '-g']],
    ['yarn', ['global', 'bin']],
  ] as const)(
    'source checkout verifies the %s global install',
    async (manager, binArgs) => {
      process.env.ALTERTABLE_UPDATE_INSTALLER = manager;
      const commands: string[] = [];
      const globalDirectory = join(testHome, `${manager}-global`);
      const globalBinDirectory =
        manager === 'npm' && process.platform !== 'win32'
          ? join(globalDirectory, 'bin')
          : globalDirectory;
      const installedCli = join(
        globalBinDirectory,
        process.platform === 'win32' ? 'altertable.cmd' : 'altertable'
      );
      const result = await installCliUpdate(UPDATE_TEST_VERSION, {
        stdio: 'pipe',
        installation: {
          kind: 'source',
          executablePath: '/repo/cli/src/cli.ts',
          reason: 'test',
        },
        spawnImpl: ((command: string, args: string[]) => {
          commands.push([command, ...args].join(' '));
          if (command === manager && args.join(' ') === binArgs.join(' ')) {
            return {
              status: 0,
              signal: null,
              stdout: globalDirectory,
              stderr: '',
              pid: 1,
              output: [],
            };
          }
          if (command === installedCli) {
            return {
              status: 0,
              signal: null,
              stdout: UPDATE_TEST_VERSION,
              stderr: '',
              pid: 1,
              output: [],
            };
          }
          return {
            status: 0,
            signal: null,
            stdout: '',
            stderr: '',
            pid: 1,
            output: [],
          };
        }) as unknown as typeof import('node:child_process').spawnSync,
      });

      expect(commands[0]).toContain(
        `${UpdaterConfig.packageName}@${UPDATE_TEST_VERSION}`
      );
      expect(commands[1]).toBe([manager, ...binArgs].join(' '));
      expect(commands[2]).toBe(`${installedCli} --version`);
      expect(commands).not.toContain('altertable --version');
      expect(result.method).toBe('package-manager');
      expect(result.verified_version).toBe(UPDATE_TEST_VERSION);
    }
  );
});

describe('automatic update checks', () => {
  test('resolves top-level commands with root value flags', async () => {
    const root = buildMainCommand();
    for (const [rawArgs, expected] of [
      [['--profile', 'dev', 'query'], 'query'],
      [['--connect-timeout', '3', 'query'], 'query'],
      [['--read-timeout=10', 'query'], 'query'],
      [['--', 'query'], undefined],
    ] as const) {
      const selection = await resolveCommandSelection(root, rawArgs);
      expect(selection.commandPath.at(0)).toBe(expected);
    }
  });

  test('requires human stderr and skips JSON output', () => {
    expect(
      shouldRunAutomaticUpdateCheck({
        context: { debug: false, json: false, agent: false },
        commandName: 'context',
        state: {},
        stderrIsTTY: true,
      })
    ).toBe(true);

    expect(
      shouldRunAutomaticUpdateCheck({
        context: { debug: false, json: true, agent: false },
        commandName: 'context',
        state: {},
        stderrIsTTY: true,
      })
    ).toBe(false);

    expect(
      shouldRunAutomaticUpdateCheck({
        context: { debug: false, json: false, agent: false },
        commandName: 'context',
        state: {},
        stderrIsTTY: false,
      })
    ).toBe(false);
  });

  test('honors interval policy and environment opt-out', () => {
    kvSet(configFile(), UpdaterConfig.configKeys.checkInterval, 'never');
    expect(getUpdateCheckInterval()).toBe('never');
    expect(
      shouldRunAutomaticUpdateCheck({
        context: { debug: false, json: false, agent: false },
        commandName: 'context',
        state: {},
        stderrIsTTY: true,
      })
    ).toBe(false);

    kvSet(configFile(), UpdaterConfig.configKeys.checkInterval, 'daily');
    process.env.ALTERTABLE_NO_UPDATE_CHECK = '1';
    expect(
      shouldRunAutomaticUpdateCheck({
        context: { debug: false, json: false, agent: false },
        commandName: 'context',
        state: {},
        stderrIsTTY: true,
      })
    ).toBe(false);
  });

  test('skips commands configured for automatic update checks', () => {
    expect(UpdaterConfig.automaticCheckSkipCommands).toContain('doctor');
    for (const commandName of UpdaterConfig.automaticCheckSkipCommands) {
      expect(
        shouldRunAutomaticUpdateCheck({
          context: { debug: false, json: false, agent: false },
          commandName,
          state: {},
          stderrIsTTY: true,
        })
      ).toBe(false);
    }
  });

  test('detects package manager from environment', () => {
    expect(
      detectInstallManager({ npm_config_user_agent: 'pnpm/9.0.0 npm/? node/?' })
    ).toBe('pnpm');
    expect(detectInstallManager({ BUN_INSTALL: '/tmp/bun' })).toBe('bun');
    expect(detectInstallManager({ ALTERTABLE_UPDATE_INSTALLER: 'yarn' })).toBe(
      'yarn'
    );
    expect(() =>
      detectInstallManager({ ALTERTABLE_UPDATE_INSTALLER: 'invalid' })
    ).toThrow(ConfigurationError);
  });

  test('does not reject when failure state persistence is unavailable', async () => {
    mkdirSync(join(testHome, UpdaterConfig.stateFileName));

    await maybeShowUpdateNotice({
      context: { debug: false, json: false, agent: false },
      commandName: 'context',
      stderrIsTTY: true,
      fetchImpl: (async () => {
        throw new Error('network unavailable');
      }) as unknown as typeof fetch,
    });
  });

  test('does not reject when automatic check policy cannot read config', async () => {
    const invalidConfigHome = join(testHome, 'not-a-directory');
    writeFileSync(invalidConfigHome, '');
    process.env.ALTERTABLE_CONFIG_HOME = invalidConfigHome;

    await maybeShowUpdateNotice({
      context: { debug: false, json: false, agent: false },
      commandName: 'context',
      stderrIsTTY: true,
      fetchImpl: jsonFetch({ version: UPDATE_TEST_VERSION }),
    });
  });

  test('writes automatic notices to metadata output', async () => {
    const stderr: string[] = [];
    const runtime = createCliRuntime({
      debug: false,
      json: false,
      agent: false,
    });
    runtime.output.writeMetadata = lines => {
      stderr.push(...lines);
    };

    await runWithCliRuntime(runtime, async () => {
      await maybeShowUpdateNotice({
        context: { debug: false, json: false, agent: false },
        commandName: 'context',
        stderrIsTTY: true,
        fetchImpl: jsonFetch({ version: UPDATE_TEST_VERSION }),
      });
    });

    expect(stderr.join('\n')).toContain(
      `Update available: Altertable CLI ${UPDATE_TEST_VERSION}`
    );
    expect(stderr.join('\n')).toContain('altertable update');
  });

  test('writes cached update notices without refreshing release metadata', async () => {
    await checkForUpdate({
      fetchImpl: jsonFetch({ version: UPDATE_TEST_VERSION }),
    });
    const stderr: string[] = [];
    let fetchCalls = 0;

    await maybeShowUpdateNotice({
      context: { debug: false, json: false, agent: false },
      commandName: 'help',
      stderrIsTTY: true,
      fetchImpl: (async () => {
        fetchCalls += 1;
        throw new Error('cached notices should not fetch');
      }) as unknown as typeof fetch,
      sink: {
        json: false,
        debug: false,
        writeStderr() {},
        writeJson() {},
        writeRaw() {},
        writeBytes() {},
        writeHuman() {},
        writeMetadata(lines) {
          stderr.push(...lines);
        },
      },
    });

    expect(fetchCalls).toBe(0);
    expect(stderr.join('\n')).toContain(
      `Update available: Altertable CLI ${UPDATE_TEST_VERSION}`
    );
  });

  test('falls back to a cached notice when a scheduled refresh fails', async () => {
    await checkForUpdate({
      fetchImpl: jsonFetch({ version: UPDATE_TEST_VERSION }),
    });
    const state = readUpdateState();
    const stderr: string[] = [];

    await maybeShowUpdateNotice({
      context: { debug: false, json: false, agent: false },
      commandName: 'context',
      stderrIsTTY: true,
      now: new Date(
        Date.parse(state.last_checked_at ?? '') + 24 * 60 * 60 * 1000
      ),
      fetchImpl: (async () => {
        throw new Error('network unavailable');
      }) as unknown as typeof fetch,
      sink: {
        json: false,
        debug: false,
        writeStderr() {},
        writeJson() {},
        writeRaw() {},
        writeBytes() {},
        writeHuman() {},
        writeMetadata(lines) {
          stderr.push(...lines);
        },
      },
    });

    expect(stderr.join('\n')).toContain(
      `Update available: Altertable CLI ${UPDATE_TEST_VERSION}`
    );
    expect(readUpdateState().last_error).toBe(
      'Unable to check for CLI updates.'
    );
  });
});

describe('update command', () => {
  test('checks an explicit target version without network', async () => {
    const output = await runUpdateCommand([
      'update',
      UPDATE_TEST_VERSION,
      '--check',
    ]);

    expect(output.stdout[0]).toBe(
      [
        `A new version of Altertable CLI is available: v${UPDATE_TEST_VERSION} (current v${VERSION})`,
        `Run ${UpdaterConfig.commands.selfUpdate} to install it.`,
      ].join('\n')
    );
    expect(output.stdout[0]).not.toContain('Install:');
    expect(output.stdout[0]).not.toContain('Release:');
  });

  test('reports an explicit target that is already installed', async () => {
    const output = await runUpdateCommand(['update', VERSION]);

    expect(output.stdout[0]).toBe(
      `Target version v${VERSION} is already installed.`
    );
  });

  test('checks an explicit target that is older than the installed version', async () => {
    const targetVersion = '1.1.0';
    const output = await runUpdateCommand(['update', targetVersion, '--check']);

    expect(output.stdout[0]).toBe(
      [
        `Target version v${targetVersion} is older than installed Altertable CLI v${VERSION}.`,
        `Run altertable update ${targetVersion} --force to install it anyway.`,
      ].join('\n')
    );
  });

  test('upgrade aliases update', async () => {
    const output = await runUpdateCommand([
      'upgrade',
      UPDATE_TEST_VERSION,
      '--check',
    ]);

    expect(output.stdout[0]).toContain(
      `A new version of Altertable CLI is available: v${UPDATE_TEST_VERSION}`
    );
  });

  test('installs the latest release by default', async () => {
    const output: CapturedCommandOutput = { stdout: [], stderr: [] };
    const runtime = createCliRuntime({
      debug: false,
      json: false,
      agent: false,
    });
    runtime.output.writeHuman = text => output.stdout.push(text);
    runtime.output.writeMetadata = lines => output.stderr.push(...lines);
    let installedVersion = '';
    const dependencies: UpdateCommandDependencies = {
      async checkForUpdate() {
        return await checkForUpdate({
          fetchImpl: jsonFetch({ version: UPDATE_TEST_VERSION }),
        });
      },
      async installCliUpdate(version) {
        installedVersion = version;
        return {
          installed_version: version,
          verified_version: version,
          method: 'github-binary',
          target_path: '/tmp/altertable',
        };
      },
    };

    await executeUpdateCommand({}, runtime.output, dependencies);

    expect(installedVersion).toBe(UPDATE_TEST_VERSION);
    expect(output.stderr).toEqual([
      `Altertable CLI v${UPDATE_TEST_VERSION} is out! You're on v${VERSION}`,
    ]);
    const summary = output.stdout.join('\n');
    expect(summary).toStartWith('Upgraded.\n');
    expect(summary).not.toContain('Welcome');
    expect(summary).toContain(
      `Release notes for Altertable CLI v${UPDATE_TEST_VERSION}:`
    );
    expect(summary).toContain(`/releases/tag/v${UPDATE_TEST_VERSION}`);
    expect(summary).toContain(
      'https://github.com/altertable-ai/altertable-cli/issues'
    );
    expect(summary).toContain(`/compare/v${VERSION}...v${UPDATE_TEST_VERSION}`);
  });

  test('keeps installation JSON free of human output', async () => {
    const runtime = createCliRuntime({
      debug: false,
      json: true,
      agent: false,
    });
    const humanOutput: string[] = [];
    const jsonOutput: unknown[] = [];
    runtime.output.writeHuman = text => humanOutput.push(text);
    runtime.output.writeMetadata = lines => humanOutput.push(...lines);
    runtime.output.writeJson = data => jsonOutput.push(data);
    const installed = {
      installed_version: UPDATE_TEST_VERSION,
      verified_version: UPDATE_TEST_VERSION,
      method: 'github-binary' as const,
      target_path: '/tmp/altertable',
    };
    await executeUpdateCommand(
      { version: UPDATE_TEST_VERSION },
      runtime.output,
      {
        checkForUpdate,
        async installCliUpdate(_version, options) {
          expect(options?.stdio).toBe('pipe');
          return installed;
        },
      }
    );
    expect(humanOutput).toEqual([]);
    expect(jsonOutput).toEqual([installed]);
  });

  test('does not announce success when installation fails', async () => {
    const runtime = createCliRuntime({
      debug: false,
      json: false,
      agent: false,
    });
    const humanOutput: string[] = [];
    runtime.output.writeHuman = text => humanOutput.push(text);
    runtime.output.writeMetadata = () => {};
    const rejected = expect(
      executeUpdateCommand({ version: UPDATE_TEST_VERSION }, runtime.output, {
        checkForUpdate,
        async installCliUpdate() {
          throw new Error('Installation failed');
        },
      })
    ).rejects.toThrow('Installation failed');
    expect(humanOutput).toEqual([]);
    return rejected;
  });

  test('rejects a downgrade unless forced', () => {
    return expect(runUpdateCommand(['update', '1.1.0'])).rejects.toThrow(
      'Target version v1.1.0 is older'
    );
  });

  test.each([
    {
      version: '1.1.0',
      announcement: `Downgrading Altertable CLI to v1.1.0. You're on v${VERSION}`,
      outcome: 'Downgraded.',
    },
    {
      version: VERSION,
      announcement: `Reinstalling Altertable CLI v${VERSION}.`,
      outcome: 'Reinstalled.',
    },
  ])(
    'describes a forced $outcome accurately',
    async ({ version, announcement, outcome }) => {
      const runtime = createCliRuntime({
        debug: false,
        json: false,
        agent: false,
      });
      const stdout: string[] = [];
      const stderr: string[] = [];
      runtime.output.writeHuman = text => stdout.push(text);
      runtime.output.writeMetadata = lines => stderr.push(...lines);
      let installedVersion = '';
      await executeUpdateCommand({ version, force: true }, runtime.output, {
        checkForUpdate,
        async installCliUpdate(version) {
          installedVersion = version;
          return {
            installed_version: version,
            verified_version: version,
            method: 'github-binary',
            target_path: '/tmp/altertable',
          };
        },
      });
      expect(installedVersion).toBe(version);
      expect(stderr).toEqual([announcement]);
      expect(stdout[0]).toStartWith(`${outcome}\n`);
      expect(stdout[0]).toContain(
        `Release notes for Altertable CLI v${version}:`
      );
      expect(stdout[0]).not.toContain("What's new");
      if (version === VERSION) {
        expect(stdout[0]).not.toContain('Commit log:');
      }
    }
  );

  test('rejects the removed install positional', () => {
    return expect(
      runUpdateCommand(['update', 'install', '--check'])
    ).rejects.toThrow('Invalid update version: install.');
  });

  test('rejects extra positional versions', () => {
    return expect(
      runUpdateCommand(['update', UPDATE_TEST_VERSION, 'extra', '--check'])
    ).rejects.toThrow('Unexpected argument: extra.');
  });

  test('only exposes the simple public arguments', () => {
    expect(
      Object.keys(createUpdateCommand(buildMainCommand).args ?? {}).sort()
    ).toEqual(['check', 'force', 'version']);
  });

  test('rejects an invalid source environment override', () => {
    process.env.ALTERTABLE_UPDATE_SOURCE = 'invalid';

    expect(() => resolveUpdateSource()).toThrow(ConfigurationError);
  });
});
