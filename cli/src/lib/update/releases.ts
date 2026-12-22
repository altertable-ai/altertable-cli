import { readEnv } from '@/lib/env.ts';
import {
  CliError,
  errorMessage,
  HttpError,
  NetworkError,
  TimeoutError,
} from '@/lib/errors.ts';
import { isRecord } from '@/lib/object.ts';
import { isValidVersion, normalizeVersion } from '@/lib/update/version.ts';
import { CLI_PACKAGE_METADATA } from '@/package-metadata.ts';
import {
  RELEASE_CHECKSUMS_ASSET,
  RELEASE_TARGETS,
} from '@/release-manifest.ts';
import { USER_AGENT } from '@/version.ts';

export type UpdateSource = 'npm' | 'github';

export type ReleaseInfo = {
  version: string;
  source: UpdateSource;
  releaseUrl: string;
};

export type RequestOptions = {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

const RELEASES_PAGE = `https://github.com/${CLI_PACKAGE_METADATA.repositorySlug}/releases`;
export const METADATA_TIMEOUT_MS = 10_000;
// Covers the full release binary body (~100 MB), not just the response headers.
const DOWNLOAD_TIMEOUT_MS = 300_000;

export function resolveUpdateSource(): UpdateSource {
  return readEnv('ALTERTABLE_UPDATE_SOURCE') ?? 'npm';
}

export function releaseUrlForSource(
  source: UpdateSource,
  version: string
): string {
  const normalized = normalizeVersion(version);
  return source === 'github'
    ? `${RELEASES_PAGE}/tag/v${normalized}`
    : `https://www.npmjs.com/package/${encodeURIComponent(CLI_PACKAGE_METADATA.name)}/v/${normalized}`;
}

export async function fetchLatestRelease(
  options: RequestOptions = {}
): Promise<ReleaseInfo> {
  const source = resolveUpdateSource();
  if (source === 'github') {
    const { version, releaseUrl } = await fetchGitHubRelease(
      undefined,
      options
    );
    return { version, source, releaseUrl };
  }

  const registry =
    readEnv('ALTERTABLE_UPDATE_REGISTRY_URL') ?? 'https://registry.npmjs.org';
  const data = await fetchMetadata(
    `${registry.replace(/\/+$/, '')}/${encodeURIComponent(CLI_PACKAGE_METADATA.name)}/latest`,
    options,
    {
      message: `No published npm release found for ${CLI_PACKAGE_METADATA.name}.`,
      advice:
        'Try GitHub releases instead: ALTERTABLE_UPDATE_SOURCE=github altertable update',
    }
  );
  const version = readVersion(data.version, 'npm package', 'version');
  return { version, source, releaseUrl: releaseUrlForSource(source, version) };
}

export type GitHubBinaryRelease = {
  version: string;
  assetName: string;
  assetDownloadUrl: string;
  checksumsDownloadUrl: string;
};

export async function fetchGitHubBinaryRelease(
  version: string,
  options: RequestOptions & { platform?: string } = {}
): Promise<GitHubBinaryRelease> {
  const assetName = releaseAssetName(options.platform);
  const release = await fetchGitHubRelease(version, options);
  return {
    version: release.version,
    assetName,
    assetDownloadUrl: assetDownloadUrl(release.assets, assetName),
    checksumsDownloadUrl: assetDownloadUrl(
      release.assets,
      RELEASE_CHECKSUMS_ASSET
    ),
  };
}

export function releaseAssetName(
  platform = `${process.platform}-${process.arch}`
): string {
  const target = RELEASE_TARGETS.find(
    candidate => candidate.platform === platform
  );
  if (!target) {
    throw new CliError(`Unsupported self-update platform: ${platform}.`, {
      details: `Download a release manually from ${RELEASES_PAGE}.`,
    });
  }
  return target.asset;
}

async function fetchGitHubRelease(
  version: string | undefined,
  options: RequestOptions
): Promise<{ version: string; releaseUrl: string; assets: unknown }> {
  const repository =
    readEnv('ALTERTABLE_UPDATE_GITHUB_REPO') ??
    CLI_PACKAGE_METADATA.repositorySlug;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) {
    throw new CliError(`Invalid GitHub repository slug: ${repository}.`);
  }
  const tag = version && `v${normalizeVersion(version)}`;
  const data = await fetchMetadata(
    `https://api.github.com/repos/${repository}/releases/${tag ? `tags/${tag}` : 'latest'}`,
    options,
    {
      message: `No GitHub release metadata found for ${tag ?? 'latest'}.`,
      advice: `Open releases: ${RELEASES_PAGE}`,
    }
  );
  return {
    version: readVersion(data.tag_name, 'GitHub release', 'tag_name'),
    releaseUrl:
      typeof data.html_url === 'string' ? data.html_url : RELEASES_PAGE,
    assets: data.assets,
  };
}

function readVersion(value: unknown, subject: string, field: string): string {
  if (typeof value !== 'string' || !isValidVersion(value)) {
    throw new CliError(`${subject} metadata did not include a valid ${field}.`);
  }
  return normalizeVersion(value);
}

function assetDownloadUrl(assets: unknown, name: string): string {
  const asset = Array.isArray(assets)
    ? assets.filter(isRecord).find(candidate => candidate.name === name)
    : undefined;
  if (typeof asset?.browser_download_url !== 'string') {
    throw new CliError(`GitHub release did not include ${name}.`);
  }
  return asset.browser_download_url;
}

async function fetchMetadata(
  url: string,
  { timeoutMs = METADATA_TIMEOUT_MS, fetchImpl }: RequestOptions,
  notFound: { message: string; advice: string }
): Promise<Record<string, unknown>> {
  let body: string;
  try {
    body = new TextDecoder().decode(
      await fetchBody(
        url,
        { timeoutMs, fetchImpl },
        cause => new NetworkError('Unable to check for CLI updates.', { cause })
      )
    );
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) {
      throw new CliError(notFound.message, {
        cause: error,
        details: [
          `Checked: ${url}`,
          notFound.advice,
          'If you are running from a source checkout, update it with git pull.',
        ].join('\n'),
      });
    }
    throw error;
  }
  try {
    const data: unknown = JSON.parse(body);
    return isRecord(data) ? data : {};
  } catch (cause) {
    throw new CliError('Update metadata was not valid JSON.', { cause });
  }
}

export function downloadAsset(
  url: string,
  name: string,
  { timeoutMs = DOWNLOAD_TIMEOUT_MS, fetchImpl }: RequestOptions
): Promise<Uint8Array> {
  return fetchBody(url, { timeoutMs, fetchImpl }, cause =>
    cause instanceof Error &&
    (cause.name === 'TimeoutError' || cause.name === 'AbortError')
      ? new TimeoutError(
          `Timed out downloading ${name} after ${timeoutMs / 1000}s.`,
          { cause }
        )
      : new NetworkError(`Unable to download ${name}: ${errorMessage(cause)}`, {
          cause,
        })
  );
}

/** The timeout covers the whole body. `describeFailure` wraps transport errors. */
async function fetchBody(
  url: string,
  { timeoutMs, fetchImpl = fetch }: RequestOptions & { timeoutMs: number },
  describeFailure: (cause: unknown) => NetworkError
): Promise<Uint8Array> {
  let response: Response;
  let body: Uint8Array;
  try {
    response = await fetchImpl(url, {
      headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(timeoutMs),
    });
    body = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    throw describeFailure(error);
  }
  if (!response.ok) {
    throw new HttpError({
      status: response.status,
      body: new TextDecoder().decode(body),
      method: 'GET',
      url,
    });
  }
  return body;
}
