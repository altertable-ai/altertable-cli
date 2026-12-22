import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { CLI_REFERENCE_SCHEMA_VERSION } from '@/../scripts/command-reference.ts';
import {
  buildNpmBundle,
  NPM_BUNDLE_OPTIONS,
  NPM_BUNDLE_PATH,
} from '@/../scripts/npm-bundle.ts';
import { repositoryRoot, run } from '@/../scripts/process.ts';
import {
  findReleaseTargetByBunTarget,
  findReleaseTargetByPlatform,
  RELEASE_BUNDLE_ASSET,
  RELEASE_CHECKSUMS_ASSET,
  RELEASE_CLI_REFERENCE_ASSET,
  RELEASE_CLI_REFERENCE_SCHEMA_ASSET,
  RELEASE_METADATA_ASSET,
  RELEASE_TARGETS,
  releaseCiMatrix,
  type ReleaseTarget,
} from '@/../scripts/release-manifest.ts';
import { smokeCli } from '@/../scripts/smoke-cli.ts';
import { VERSION } from '@/version.ts';

import packageJson from '../package.json' with { type: 'json' };

export const RELEASE_MANIFEST_SCHEMA_VERSION = 3;
export const SUPPORTED_BUN_RUNTIME_RANGE = '>=1.1.0';
export const expectedReleaseTag = `v${VERSION}`;

export const HARDENED_COMPILE_FLAGS = [
  '--compile',
  '--minify',
  '--bytecode',
  '--format=esm',
  '--sourcemap=inline',
  '--reject-unresolved',
  '--no-compile-autoload-dotenv',
  '--no-compile-autoload-bunfig',
] as const;

const DEFAULT_OUTPUT_DIRECTORY = join(repositoryRoot, 'dist');

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      all: { type: 'boolean' },
      bundle: { type: 'boolean' },
      native: { type: 'boolean' },
      target: { type: 'string' },
      tag: { type: 'string', default: expectedReleaseTag },
      'output-dir': { type: 'string', default: DEFAULT_OUTPUT_DIRECTORY },
    },
  });
  const outputDirectory = values['output-dir'];
  const [command] = positionals;

  if (command === 'matrix') {
    console.log(JSON.stringify(releaseCiMatrix()));
    return;
  }
  if (command === 'smoke') {
    if (!values.target) throw new Error('smoke requires --target=<target>.');
    await smokeReleaseTarget(requireTarget(values.target), outputDirectory);
    return;
  }

  await assertToolchain();
  assertReleaseTag(values.tag);
  if (command === 'verify') {
    console.log(
      `Release contract verified for Bun ${Bun.version} and ${expectedReleaseTag}.`
    );
    return;
  }
  if (command === 'finalize') {
    const metadata = await writeReleaseMetadata(outputDirectory);
    console.log(`Finalized ${metadata.artifacts.length} release artifacts.`);
    return;
  }
  if (command !== 'build') {
    throw new Error(
      'Usage: release.ts <matrix|verify|build|finalize|smoke> [--native|--bundle|--all|--target=<target>]'
    );
  }

  if (values.bundle && !values.all) {
    console.log(
      `Built ${await buildJavaScriptBundle(outputDirectory)} (Bun JavaScript bundle).`
    );
    return;
  }
  const targets = values.all
    ? RELEASE_TARGETS
    : values.target
      ? [requireTarget(values.target)]
      : values.native
        ? [nativeReleaseTarget()]
        : undefined;
  if (!targets) {
    throw new Error(
      'build requires --native, --bundle, --all, or --target=<target>.'
    );
  }
  // Every executable compiles the npm bundle, so it is built once up front.
  if (values.all) await buildJavaScriptBundle(outputDirectory);
  else await buildNpmBundle();
  for (const target of targets) {
    const outputPath = await compileReleaseTarget(target, outputDirectory);
    console.log(`Built ${outputPath} (${target.bunTarget}).`);
  }
  if (values.all) {
    const metadata = await writeReleaseMetadata(outputDirectory);
    console.log(`Finalized ${metadata.artifacts.length} release artifacts.`);
  }
}

function requireTarget(bunTarget: string): ReleaseTarget {
  const target = findReleaseTargetByBunTarget(bunTarget);
  if (!target) {
    throw new Error(`Unsupported Bun release target: ${bunTarget}.`);
  }
  return target;
}

export function nativeReleaseTarget(
  platform: NodeJS.Platform = process.platform,
  architecture: string = process.arch
): ReleaseTarget {
  const target = findReleaseTargetByPlatform(`${platform}-${architecture}`);
  if (!target) {
    throw new Error(
      `Unsupported native release platform: ${platform}-${architecture}.`
    );
  }
  return target;
}

type ToolchainContract = {
  bunVersion: string;
  packageManager: string;
  enginesBun: string;
};

export async function readToolchainContract(): Promise<ToolchainContract> {
  return {
    bunVersion: (
      await Bun.file(join(repositoryRoot, '.bun-version')).text()
    ).trim(),
    packageManager: packageJson.packageManager,
    enginesBun: packageJson.engines.bun,
  };
}

export async function assertToolchain(
  actualBunVersion = Bun.version
): Promise<ToolchainContract> {
  const contract = await readToolchainContract();
  const expectedPackageManager = `bun@${contract.bunVersion}`;

  if (contract.packageManager !== expectedPackageManager) {
    throw new Error(
      `packageManager must be ${expectedPackageManager}; received ${contract.packageManager}.`
    );
  }
  if (contract.enginesBun !== SUPPORTED_BUN_RUNTIME_RANGE) {
    throw new Error(
      `engines.bun must preserve the supported runtime range ${SUPPORTED_BUN_RUNTIME_RANGE}; received ${contract.enginesBun}.`
    );
  }
  if (actualBunVersion !== contract.bunVersion) {
    throw new Error(
      `Release builds require Bun ${contract.bunVersion}; received ${actualBunVersion}.`
    );
  }
  if (packageJson.version !== VERSION) {
    throw new Error(
      `cli/package.json version (${packageJson.version}) must match cli/src/version.ts (${VERSION}).`
    );
  }
  return contract;
}

export function assertReleaseTag(tag: string): void {
  if (tag !== expectedReleaseTag) {
    throw new Error(
      `Release tag must be ${expectedReleaseTag}; received ${tag}.`
    );
  }
}

async function smokeReleaseTarget(
  target: ReleaseTarget,
  outputDirectory: string
): Promise<void> {
  const executable = join(outputDirectory, target.asset);
  const verifySignature = signatureVerificationCommand(target, executable);
  if (verifySignature) await run(verifySignature);
  await smokeCli([executable]);
  console.log(`Smoke-tested ${target.asset} (${target.platform}).`);
}

export function signatureVerificationCommand(
  target: ReleaseTarget,
  executable: string
): string[] | undefined {
  if (target.os !== 'darwin') return undefined;
  return ['codesign', '--verify', '--strict', executable];
}

/** Builds the npm bundle and stages the same bytes as a GitHub asset. */
export async function buildJavaScriptBundle(
  outputDirectory: string
): Promise<string> {
  await mkdir(outputDirectory, { recursive: true });
  const outputPath = join(outputDirectory, RELEASE_BUNDLE_ASSET);
  await copyFile(await buildNpmBundle(), outputPath);
  return outputPath;
}

async function compileReleaseTarget(
  target: ReleaseTarget,
  outputDirectory: string
): Promise<string> {
  await mkdir(outputDirectory, { recursive: true });
  const outputPath = join(outputDirectory, target.asset);
  await run(compileCommand(target, outputPath));
  const signingCommand = darwinSignatureCommand(target, outputPath);
  if (signingCommand) await run(signingCommand);
  return outputPath;
}

export function compileCommand(
  target: ReleaseTarget,
  outputPath: string
): string[] {
  return [
    process.execPath,
    'build',
    NPM_BUNDLE_PATH,
    ...HARDENED_COMPILE_FLAGS,
    `--target=${target.bunTarget}`,
    `--outfile=${outputPath}`,
  ];
}

export function darwinSignatureCommand(
  target: ReleaseTarget,
  executable: string
): string[] | undefined {
  if (target.os !== 'darwin') return undefined;
  return ['codesign', '--force', '--sign', '-', '--timestamp=none', executable];
}

type ReleaseArtifact = {
  kind: 'native' | 'javascript' | 'documentation';
  file: string;
  bytes: number;
  sha256: string;
  platform?: string;
  bunTarget?: string;
  recipe:
    | {
        builder: 'bun-build-executable';
        bunVersion: string;
        target: string;
        flags: readonly string[];
      }
    | {
        builder: 'bun-build';
        bunVersion: string;
        target: 'bun';
        minify: boolean;
        sourcemap: 'none';
      }
    | {
        builder: 'command-reference';
        schemaVersion: number;
      };
};

type ReleaseMetadata = {
  schemaVersion: number;
  name: string;
  version: string;
  tag: string;
  toolchain: {
    bunVersion: string;
  };
  artifacts: ReleaseArtifact[];
};

/** Describes and checksums the artifacts already present in `outputDirectory`. */
export async function writeReleaseMetadata(
  outputDirectory: string
): Promise<ReleaseMetadata> {
  await stageCommandReferenceAssets(outputDirectory);
  const metadata: ReleaseMetadata = {
    schemaVersion: RELEASE_MANIFEST_SCHEMA_VERSION,
    name: packageJson.name,
    version: VERSION,
    tag: expectedReleaseTag,
    toolchain: { bunVersion: Bun.version },
    artifacts: await Promise.all([
      ...RELEASE_TARGETS.map(async (target): Promise<ReleaseArtifact> => ({
        kind: 'native',
        ...(await describeFile(outputDirectory, target.asset)),
        platform: target.platform,
        bunTarget: target.bunTarget,
        recipe: {
          builder: 'bun-build-executable',
          bunVersion: Bun.version,
          target: target.bunTarget,
          flags: HARDENED_COMPILE_FLAGS,
        },
      })),
      describeFile(outputDirectory, RELEASE_BUNDLE_ASSET).then(
        (file): ReleaseArtifact => ({
          kind: 'javascript',
          ...file,
          recipe: {
            builder: 'bun-build',
            bunVersion: Bun.version,
            ...NPM_BUNDLE_OPTIONS,
          },
        })
      ),
      ...[RELEASE_CLI_REFERENCE_ASSET, RELEASE_CLI_REFERENCE_SCHEMA_ASSET].map(
        async (asset): Promise<ReleaseArtifact> => ({
          kind: 'documentation',
          ...(await describeFile(outputDirectory, asset)),
          recipe: {
            builder: 'command-reference',
            schemaVersion: CLI_REFERENCE_SCHEMA_VERSION,
          },
        })
      ),
    ]),
  };
  await writeAtomic(
    join(outputDirectory, RELEASE_METADATA_ASSET),
    `${JSON.stringify(metadata, null, 2)}\n`
  );

  const checksums = [
    ...metadata.artifacts,
    await describeFile(outputDirectory, RELEASE_METADATA_ASSET),
  ]
    .sort((left, right) => left.file.localeCompare(right.file))
    .map(({ sha256, file }) => `${sha256}  ${file}\n`);
  await writeAtomic(
    join(outputDirectory, RELEASE_CHECKSUMS_ASSET),
    checksums.join('')
  );
  return metadata;
}

/** Copies the committed command reference after checking it matches this release. */
async function stageCommandReferenceAssets(
  outputDirectory: string
): Promise<void> {
  const referencePath = join(repositoryRoot, RELEASE_CLI_REFERENCE_ASSET);
  const schemaPath = join(repositoryRoot, RELEASE_CLI_REFERENCE_SCHEMA_ASSET);
  const reference = await Bun.file(referencePath).json();
  const schema = await Bun.file(schemaPath).json();
  for (const [label, actual, expected] of [
    ['CLI version', reference.cliVersion, VERSION],
    [
      'reference schema version',
      reference.schemaVersion,
      CLI_REFERENCE_SCHEMA_VERSION,
    ],
    [
      'JSON Schema version',
      schema.properties?.schemaVersion?.const,
      CLI_REFERENCE_SCHEMA_VERSION,
    ],
  ]) {
    if (actual !== expected) {
      throw new Error(
        `Command reference ${label} must be ${expected}; received ${actual}. Run: bun run generate:commands`
      );
    }
  }
  await copyFile(
    referencePath,
    join(outputDirectory, RELEASE_CLI_REFERENCE_ASSET)
  );
  await copyFile(
    schemaPath,
    join(outputDirectory, RELEASE_CLI_REFERENCE_SCHEMA_ASSET)
  );
}

async function describeFile(
  directory: string,
  name: string
): Promise<Pick<ReleaseArtifact, 'file' | 'bytes' | 'sha256'>> {
  const file = Bun.file(join(directory, name));
  if (!(await file.exists()) || file.size === 0) {
    throw new Error(`Missing or empty release artifact: ${name}.`);
  }
  return { file: name, bytes: file.size, sha256: await sha256(file) };
}

async function sha256(file: Blob): Promise<string> {
  const hasher = new Bun.CryptoHasher('sha256');
  hasher.update(await file.arrayBuffer());
  return hasher.digest('hex');
}

async function writeAtomic(path: string, contents: string): Promise<void> {
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  await Bun.write(temporaryPath, contents);
  await rename(temporaryPath, path);
}

if (import.meta.main) await main();
