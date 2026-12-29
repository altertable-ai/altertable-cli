import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { recommendedDataAppVersion } from '@/commands/app/lib/package.ts';
import { loadDataAppPayload } from '@/commands/app/lib/payload.ts';
import {
  captureBun,
  installAppPackages,
  runAppCommands,
} from '@/commands/app/lib/run.ts';
import { configDir } from '@/lib/config-files.ts';
import { ConfigurationError } from '@/lib/errors.ts';

export type AppManifest = {
  title: string;
  scope: { organization: string; environment: string };
  appearance?: unknown;
};

/** Reads the declaration of a local data app project. */
export async function readAppManifest(
  directory: string,
  previewDirectory?: string
): Promise<AppManifest> {
  try {
    const source = await readFile(join(directory, 'app.ts'), 'utf8');
    return await extractAppManifest(
      source,
      previewDirectory ?? (await installFilePreview())
    );
  } catch (cause) {
    throw new ConfigurationError(
      `Cannot read a valid app.ts in ${directory}.`,
      { cause }
    );
  }
}

/** Parse literals in the pinned tooling process, without evaluating app code. */
export async function extractAppManifest(
  source: string,
  previewDirectory: string
): Promise<AppManifest> {
  // Run the compiler in the installed preview project, outside the CLI bundle.
  const { stdout, stderr, exitCode } = await captureBun(
    [join(previewDirectory, 'extract-manifest.js')],
    previewDirectory,
    source
  );
  if (exitCode !== 0) {
    throw new ConfigurationError(
      `Could not extract the data app manifest.\n${stderr.trim()}`
    );
  }
  const { manifest, diagnostics } = JSON.parse(stdout) as {
    manifest: Partial<AppManifest> | null;
    diagnostics: { message: string; start: { line: number; column: number } }[];
  };
  if (!manifest) {
    const details = diagnostics
      .slice(0, 3)
      .map(({ message, start }) => `${start.line}:${start.column}: ${message}`)
      .join('\n');
    throw new ConfigurationError(
      `Could not extract the data app manifest.\n${details}`
    );
  }
  if (typeof manifest.title !== 'string' || !manifest.title.trim())
    throw new ConfigurationError('The data app declaration needs a title.');
  return manifest as AppManifest;
}

/** Prepares the project that previews single-file apps, and returns its path. */
export async function installFilePreview({
  quiet = false,
} = {}): Promise<string> {
  const dataAppPayload = await loadDataAppPayload();
  const version = recommendedDataAppVersion(dataAppPayload);
  const directory = join(configDir(), 'data-app-dev', version);
  await mkdir(directory, { recursive: true });
  await Promise.all(
    Object.entries(dataAppPayload.filePreview).map(([name, content]) =>
      writeFile(join(directory, name), content)
    )
  );
  if (quiet) await installAppPackages(directory);
  else if ((await runAppCommands(directory, ['install-frozen'])) !== 0) {
    throw new ConfigurationError('Could not install the file preview runtime.');
  }
  return directory;
}
