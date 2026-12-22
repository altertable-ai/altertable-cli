import { capture } from '@/../scripts/process.ts';
import { smokeDataApp } from '@/../scripts/smoke-data-app.ts';
import { smokeVisualization } from '@/../scripts/smoke-visualization.ts';
import { VERSION } from '@/version.ts';

/** Checks a built CLI, given the command that starts it, the way a user would run it. */
export async function smokeCli(
  command: string[],
  options: { scaffoldOnly?: boolean } = {}
): Promise<void> {
  const version = (await capture([...command, '--version'])).trim();
  if (version !== VERSION) {
    throw new Error(
      `${command.join(' ')} reported version ${version}; expected ${VERSION}.`
    );
  }

  const help = await capture([...command, '--no-agent', '--help']);
  if (!help.includes('Altertable CLI') || !help.includes('Commands')) {
    throw new Error(`${command.join(' ')} returned incomplete help output.`);
  }

  const specification = JSON.parse(
    await capture([...command, 'api', 'spec', '--json'])
  ) as { openapi?: string };
  if (specification.openapi !== '3.1.0') {
    throw new Error(
      `${command.join(' ')} returned an unexpected OpenAPI document.`
    );
  }

  await smokeVisualization(command);
  await smokeDataApp(command, options);
}
