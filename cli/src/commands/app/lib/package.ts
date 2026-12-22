import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { DataAppPayload } from '@/commands/app/lib/distribution.ts';
import { ConfigurationError } from '@/lib/errors.ts';
import { isRecord } from '@/lib/object.ts';

export const dataAppPackage = '@altertable/data-app';
export const dataAppPackages = [
  dataAppPackage,
  '@altertable/data-app-react',
  '@altertable/data-app-embed',
  '@altertable/data-app-bun',
  '@altertable/data-app-worker',
  '@altertable/data-app-manifest',
] as const;

export async function requirePublishedDataApp(
  directory: string
): Promise<void> {
  const { dataAppVersions } = await readAppPackages(directory);
  if (new Set(dataAppVersions.values()).size > 1) {
    throw new ConfigurationError(
      'Data app packages must resolve to the same version.'
    );
  }
}

export type AppPackages = {
  source: { manifest: string; lock: string };
  manifest: AppPackage;
  lock: AppLock;
  /** Installed version of each data app package the app declares. */
  dataAppVersions: Map<string, string>;
};

/** Reads an app's package.json and the bun.lock that resolves it. */
export async function readAppPackages(directory: string): Promise<AppPackages> {
  const manifestSource = await readAppFile(directory, 'package.json');
  const manifest = parseAppPackage(manifestSource);
  if (!manifest) {
    throw new ConfigurationError(
      `Cannot read a valid package.json in ${directory}.`
    );
  }
  assertPublished(dataAppPackage, manifest.dependencies[dataAppPackage]);
  const lockSource = await readAppFile(directory, 'bun.lock');
  const lock = readAppLock(lockSource, directory);

  const dataAppVersions = new Map<string, string>();
  for (const name of dataAppPackages) {
    const declared = declaredVersion(manifest, name);
    if (declared === undefined) continue;
    assertPublished(name, declared);
    if (lock.dependencies[name] !== declared) throw invalidLock(directory);
    const version = lockedVersion(lock, name);
    if (!version || !Bun.semver.satisfies(version, declared)) {
      throw new ConfigurationError(
        `bun.lock does not resolve the declared ${name} package. Run bun install and try again.`
      );
    }
    dataAppVersions.set(name, version);
  }
  return {
    source: { manifest: manifestSource, lock: lockSource },
    manifest,
    lock,
    dataAppVersions,
  };
}

async function readAppFile(directory: string, name: string): Promise<string> {
  try {
    return await readFile(join(directory, name), 'utf8');
  } catch {
    throw new ConfigurationError(
      `Cannot read a valid ${name} in ${directory}.`
    );
  }
}

type AppPackage = {
  dependencies: Record<string, string>;
  devDependencies?: Record<string, string>;
};

function parseAppPackage(source: string): AppPackage | undefined {
  try {
    const manifest: unknown = JSON.parse(source);
    const isValid =
      isRecord(manifest) &&
      isStringRecord(manifest.dependencies) &&
      (manifest.devDependencies === undefined ||
        isStringRecord(manifest.devDependencies));
    return isValid ? (manifest as AppPackage) : undefined;
  } catch {
    return undefined;
  }
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    isRecord(value) &&
    Object.values(value).every(entry => typeof entry === 'string')
  );
}

function assertPublished(name: string, reference: string | undefined): void {
  if (!reference || !/^[\d~^<>=*]/.test(reference)) {
    throw new ConfigurationError(
      `package.json needs a published ${name} version or range.`
    );
  }
}

export function declaredVersion(
  { dependencies, devDependencies }: AppPackage,
  name: string
): string | undefined {
  return dependencies[name] ?? devDependencies?.[name];
}

type AppLock = {
  /** Versions or ranges the app declared when the lockfile was written. */
  dependencies: Record<string, unknown>;
  packages: Record<string, unknown>;
};

export function readAppLock(source: string, directory: string): AppLock {
  let lock: unknown;
  try {
    lock = parseJsonc(source);
  } catch {
    throw invalidLock(directory);
  }
  const workspaces = isRecord(lock) && lock.workspaces;
  const app = isRecord(workspaces) && workspaces[''];
  if (
    !isRecord(lock) ||
    !isRecord(lock.packages) ||
    !isRecord(app) ||
    !isRecord(app.dependencies)
  ) {
    throw invalidLock(directory);
  }
  const devDependencies = isRecord(app.devDependencies)
    ? app.devDependencies
    : {};
  return {
    dependencies: { ...devDependencies, ...app.dependencies },
    packages: lock.packages,
  };
}

/** Reads JSON with comments and trailing commas, as Bun writes in bun.lock. */
function parseJsonc(source: string): unknown {
  // Matching strings first keeps their content from being taken for syntax.
  const withoutComments = source.replaceAll(
    /("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    (_match, text?: string) => text ?? ' '
  );
  const json = withoutComments.replaceAll(
    /("(?:[^"\\]|\\.)*")|,(?=\s*[}\]])/g,
    (_match, text?: string) => text ?? ''
  );
  return JSON.parse(json);
}

function invalidLock(directory: string): ConfigurationError {
  return new ConfigurationError(
    `Cannot read a valid bun.lock matching package.json in ${directory}.`
  );
}

const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/;

export function lockedVersion(
  { packages }: AppLock,
  name: string
): string | undefined {
  const entry = packages[name];
  const identifier: unknown = Array.isArray(entry) ? entry[0] : undefined;
  if (typeof identifier !== 'string' || !identifier.startsWith(`${name}@`)) {
    return undefined;
  }
  const version = identifier.slice(name.length + 1);
  return EXACT_VERSION.test(version) ? version : undefined;
}

export function starterDependencies({
  starter,
}: DataAppPayload): Record<string, string> {
  return JSON.parse(starter['package.json']!).dependencies;
}

export function recommendedDataAppVersion(payload: DataAppPayload): string {
  const version = starterDependencies(payload)[dataAppPackage];
  if (version === undefined || !EXACT_VERSION.test(version)) {
    throw new ConfigurationError(
      'The CLI starter must pin a published data app version.'
    );
  }
  return version;
}

/** Peer dependency ranges of the given packages, as the starter locks them. */
export function recommendedDataAppPeers(
  { starter }: DataAppPayload,
  names: Iterable<string>
): Record<string, string> {
  const { packages } = readAppLock(starter['bun.lock']!, 'CLI starter');
  const peers = Array.from(names, name => {
    const entry = packages[name];
    const metadata: unknown = Array.isArray(entry)
      ? entry.find(value => isRecord(value) && isRecord(value.peerDependencies))
      : undefined;
    return isRecord(metadata) && isStringRecord(metadata.peerDependencies)
      ? metadata.peerDependencies
      : {};
  });
  return Object.assign({}, ...peers) as Record<string, string>;
}
