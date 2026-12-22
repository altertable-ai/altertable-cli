import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { DataAppPayload } from '@/commands/app/lib/distribution.ts';
import {
  dataAppPackage,
  declaredVersion,
  lockedVersion,
  readAppPackages,
  recommendedDataAppPeers,
  recommendedDataAppVersion,
  starterDependencies,
  type AppPackages,
} from '@/commands/app/lib/package.ts';
import { loadDataAppPayload } from '@/commands/app/lib/payload.ts';
import {
  appDirectory,
  appDirectoryArgs,
  captureBun,
} from '@/commands/app/lib/run.ts';
import { defineCommand } from '@/lib/command.ts';
import { ConfigurationError } from '@/lib/errors.ts';

export const appUpgradeCommand = defineCommand({
  metadata: {
    name: 'upgrade',
    description:
      "Update a local data app's package to the CLI's tested version.",
    examples: [
      'altertable app upgrade',
      'altertable app upgrade --dir ./my-app',
    ],
  },
  args: appDirectoryArgs,
  async run({ args, sink }) {
    const directory = appDirectory(args.dir);
    const { upgraded, version } = await upgradeApp(directory);
    if (sink.json) {
      sink.writeJson({
        directory,
        upgraded,
        runtimeVersion: version,
        nextSteps: upgraded
          ? [
              'Run `altertable app lint` in the app directory.',
              'Restart any running `altertable app dev` server.',
            ]
          : [],
      });
    } else {
      sink.writeHuman(
        upgraded
          ? `Updated data app package to ${version}. Run \`altertable app lint\`, then restart any running \`altertable app dev\` server.`
          : `Data app package ${version} is already current.`
      );
    }
  },
});

type ResolveLock = (
  directory: string,
  names: readonly string[]
) => Promise<void>;

/** Update only the package manifest and lockfile; restore both if resolution fails. */
export async function upgradeApp(
  directory: string,
  { resolveLock = resolveLockfile }: { resolveLock?: ResolveLock } = {}
): Promise<{ upgraded: boolean; version: string }> {
  const payload = await loadDataAppPayload();
  const version = recommendedDataAppVersion(payload);
  const { source, manifest, lock, dataAppVersions } =
    await readAppPackages(directory);
  const names = [...dataAppVersions.keys()];
  const installed = [...dataAppVersions.values()];
  const current = {
    upgraded: false,
    version: dataAppVersions.get(dataAppPackage) ?? version,
  };
  // Never partially upgrade or downgrade a newer split-package installation.
  if (installed.some(other => Bun.semver.order(other, version) > 0)) {
    return current;
  }

  const peers = recommendedDataAppPeers(payload, names);
  const missingPeers = findMissingPeers(peers, manifest, lock, payload);
  if (
    Object.keys(missingPeers).length === 0 &&
    names.every(name => declaredVersion(manifest, name) === version)
  ) {
    return current;
  }

  const { dependencies, devDependencies } = manifest;
  const nextManifest = {
    ...manifest,
    dependencies: {
      ...pinVersions(dependencies, names, version),
      ...missingPeers,
    },
    ...(devDependencies && {
      devDependencies: pinVersions(devDependencies, names, version),
    }),
  };
  const nextSource = `${JSON.stringify(nextManifest, null, 2)}\n`;
  const manifestPath = join(directory, 'package.json');
  try {
    await writeFile(manifestPath, nextSource);
    await resolveLock(directory, names);
    // Bun may rewrite the root manifest; preserve all unrelated app-owned fields.
    await writeFile(manifestPath, nextSource);
    assertPeersResolved(peers, (await readAppPackages(directory)).lock);
  } catch (error) {
    const restored = await Promise.allSettled([
      writeFile(manifestPath, source.manifest),
      writeFile(join(directory, 'bun.lock'), source.lock),
    ]);
    if (restored.some(result => result.status === 'rejected')) {
      throw new ConfigurationError(
        'Upgrade failed and could not restore package.json and bun.lock.',
        { cause: error }
      );
    }
    throw error;
  }
  return { upgraded: true, version };
}

/** Peers to add, at the starter's versions. Rejects a declared one that does not fit. */
function findMissingPeers(
  peers: Record<string, string>,
  manifest: AppPackages['manifest'],
  lock: AppPackages['lock'],
  payload: DataAppPayload
): Record<string, string> {
  const defaults = starterDependencies(payload);
  const missing: Record<string, string> = {};
  for (const [name, range] of Object.entries(peers)) {
    const declared = declaredVersion(manifest, name);
    if (declared) {
      const resolved = lockedVersion(lock, name);
      if (
        resolved &&
        Bun.semver.satisfies(resolved, declared) &&
        Bun.semver.satisfies(resolved, range)
      ) {
        continue;
      }
      throw new ConfigurationError(
        `Data app package needs ${name}@${range}; app declares ${declared}. Update package.json and bun.lock before upgrading.`
      );
    }
    const fallback = defaults[name];
    if (!fallback || !Bun.semver.satisfies(fallback, range)) {
      throw new ConfigurationError(`Add ${name}@${range} before upgrading.`);
    }
    missing[name] = fallback;
  }
  return missing;
}

function pinVersions(
  dependencies: Record<string, string>,
  names: readonly string[],
  version: string
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(dependencies).map(([name, declared]) => [
      name,
      names.includes(name) ? version : declared,
    ])
  );
}

async function resolveLockfile(
  directory: string,
  names: readonly string[]
): Promise<void> {
  const { stdout, stderr, exitCode } = await captureBun(
    ['update', ...names, '--lockfile-only', '--ignore-scripts'],
    directory
  );
  if (exitCode !== 0) {
    throw new ConfigurationError(
      `Could not resolve data app dependencies; upgrade rolled back.\n${stderr || stdout}`
    );
  }
}

function assertPeersResolved(
  peers: Record<string, string>,
  lock: AppPackages['lock']
): void {
  for (const [name, range] of Object.entries(peers)) {
    const version = lockedVersion(lock, name);
    if (!version || !Bun.semver.satisfies(version, range)) {
      throw new ConfigurationError(
        `Resolved ${name} is incompatible with data app's ${range} peer requirement.`
      );
    }
  }
}
