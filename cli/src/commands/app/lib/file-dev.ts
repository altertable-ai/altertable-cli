import {
  extractAppManifest,
  installFilePreview,
} from '@/commands/app/lib/manifest.ts';
import { assertAppScope } from '@/commands/app/lib/scope.ts';
import { readAppSource } from '@/commands/app/lib/source.ts';

/** Verify source scope before granting the preview lakehouse access. */
export async function prepareFilePreview(
  file: string,
  profile: string
): Promise<string> {
  const source = await readAppSource(file);
  const directory = await installFilePreview();
  const { scope } = await extractAppManifest(source, directory);
  assertAppScope(scope, profile, 'data app file');
  return directory;
}
