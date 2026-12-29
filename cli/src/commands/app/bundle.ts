import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';

import { bundleApp, isBundledSource } from '@/commands/app/lib/bundle.ts';
import {
  extractAppManifest,
  installFilePreview,
  readAppManifest,
} from '@/commands/app/lib/manifest.ts';
import {
  appDirectory,
  appDirectoryArgs,
  installAppPackages,
} from '@/commands/app/lib/run.ts';
import { writeCommandOutput } from '@/lib/command-output.ts';
import { defineCommand } from '@/lib/command.ts';
import { CliError, ConfigurationError, isErrnoError } from '@/lib/errors.ts';
import { startProgress } from '@/lib/progress.ts';
import { span } from '@/ui/document.ts';
import { renderDisplayText } from '@/ui/terminal/styles.ts';

export const appBundleCommand = defineCommand({
  metadata: {
    name: 'bundle',
    description:
      'Bundle a local data app into the single source file that validate, publish, and update accept.',
    examples: [
      'altertable app bundle',
      'altertable app bundle --dir ./my-app --out my-app.tsx',
    ],
  },
  args: {
    ...appDirectoryArgs,
    out: {
      type: 'string',
      description:
        'Path to write the bundled React source to (default: index.tsx).',
      completion: 'file',
    },
  },
  async run({ args, sink }) {
    const directory = appDirectory(args.dir);
    if (args.out === '') throw new CliError('--out requires a file path.');
    const file = args.out ?? 'index.tsx';
    await assertReplaceable(file);
    assertLockfile(directory);

    const stopProgress = startProgress('Bundling data app');
    let title: string;
    let source: string;
    try {
      const preview = await installFilePreview({ quiet: true });
      ({ title } = await readAppManifest(directory, preview));
      await installAppPackages(directory);
      source = await bundleApp(directory);
      // The host reads the bundle, so check the declaration there as well.
      await extractAppManifest(source, preview);
    } finally {
      stopProgress();
    }
    await writeSource(file, source);

    const bytes = Buffer.byteLength(source);
    await writeCommandOutput(
      {
        kind: 'normalized',
        data: { title, directory, file, bytes },
        humanText: `Bundled ${title} to ${file}.`,
        metadataLines: [
          '',
          renderDisplayText([
            span(`Validate: altertable app validate --file ${file}`, 'subtle'),
          ]),
        ],
      },
      sink
    );
  },
});

/** Without a lockfile, each run could install and inline other versions. */
function assertLockfile(directory: string): void {
  if (['bun.lock', 'bun.lockb'].some(name => existsSync(join(directory, name))))
    return;
  // A workspace keeps its lockfile in a parent directory, and lists its packages there.
  let parent = directory;
  while (dirname(parent) !== parent) {
    parent = dirname(parent);
    const lockfile = join(parent, 'bun.lock');
    const path = relative(parent, directory).replaceAll('\\', '/');
    if (
      existsSync(lockfile) &&
      readFileSync(lockfile, 'utf8').includes(`${JSON.stringify(path)}: {`)
    )
      return;
  }
  throw new ConfigurationError(
    `Data app in ${directory} needs a bun.lock, so that every bundle has the same package versions. Run \`altertable app build\` to create it.`
  );
}

/** Replaces earlier bundles, but never source that someone wrote. */
async function assertReplaceable(file: string): Promise<void> {
  let existing: string;
  try {
    existing = await readFile(resolve(file), 'utf8');
  } catch (cause) {
    if (isErrnoError(cause, 'ENOENT')) return;
    throw new CliError(`Could not write source: ${file}`, { cause });
  }
  if (!isBundledSource(existing)) {
    throw new CliError(
      `${file} already exists and is not a bundle. Pass --out to write elsewhere.`
    );
  }
}

async function writeSource(file: string, source: string): Promise<void> {
  try {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, source);
  } catch (cause) {
    throw new CliError(`Could not write source: ${file}`, { cause });
  }
}
