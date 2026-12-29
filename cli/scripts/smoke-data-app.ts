import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { capture } from '@/../scripts/process.ts';
import { recommendedDataAppVersion } from '@/commands/app/lib/package.ts';
import { loadDataAppPayload } from '@/commands/app/lib/payload.ts';
import { errorMessage } from '@/lib/errors.ts';

type CliRunner = {
  command: string[];
  directory: string;
  env: Record<string, string | undefined>;
};

/** Exercise the shipped CLI outside the checkout, including its embedded starter and published runtime. */
export async function smokeDataApp(
  command: string[],
  options: { scaffoldOnly?: boolean } = {}
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'altertable-packaged-app-'));
  const cli: CliRunner = {
    command,
    directory,
    env: {
      ...Object.fromEntries(
        Object.entries(process.env).filter(
          ([name]) => !name.startsWith('ALTERTABLE_')
        )
      ),
      // App scripts stream their own output and require human mode.
      ALTERTABLE_AGENT_MODE: '0',
      ALTERTABLE_CONFIG_HOME: join(directory, 'config'),
    },
  };
  try {
    const app = join(directory, 'app');
    await runCli(cli, [
      'app',
      'create',
      'package-smoke',
      '--dir',
      app,
      '--without-profile',
    ]);
    await assertPublishedRuntime(app);
    if (!options.scaffoldOnly) await smokeInstalledApp(cli, app);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function runCli(cli: CliRunner, arguments_: string[]): Promise<void> {
  await capture([...cli.command, ...arguments_], {
    cwd: cli.directory,
    env: cli.env,
  });
}

/** The starter depends on published packages and vendors nothing. */
async function assertPublishedRuntime(app: string): Promise<void> {
  const version = recommendedDataAppVersion(await loadDataAppPayload());
  const { dependencies = {} } = (await Bun.file(
    join(app, 'package.json')
  ).json()) as { dependencies?: Record<string, string> };
  for (const name of [
    '@altertable/data-app',
    '@altertable/data-app-react',
    '@altertable/data-app-bun',
  ]) {
    if (dependencies[name] !== version) {
      throw new Error(
        `Packaged starter must pin ${name} to the tested release`
      );
    }
  }
  for (const name of [
    '@altertable/data-app-embed',
    '@altertable/data-app-worker',
  ]) {
    if (dependencies[name]) {
      throw new Error(`Packaged starter does not use ${name}`);
    }
  }
  if (await Bun.file(join(app, '.altertable/runtime/package.json')).exists()) {
    throw new Error('Packaged starter must not vendor the runtime');
  }
}

async function smokeInstalledApp(cli: CliRunner, app: string): Promise<void> {
  const lakehouse = serveFakeLakehouse();
  try {
    const connected: CliRunner = {
      ...cli,
      env: {
        ...cli.env,
        ALTERTABLE_API_BASE: lakehouse.url.origin,
        ALTERTABLE_LAKEHOUSE_USERNAME: LAKEHOUSE_USERNAME,
        ALTERTABLE_LAKEHOUSE_PASSWORD: LAKEHOUSE_PASSWORD,
      },
    };
    for (const arguments_ of [
      ['install', '--frozen-lockfile', '--ignore-scripts'],
      [
        '-e',
        'import { createDataClient } from "@altertable/data-app/client"; import { serveLocalApp } from "@altertable/data-app-bun"; if (typeof createDataClient !== "function" || typeof serveLocalApp !== "function") process.exit(1);',
      ],
    ]) {
      await capture([process.execPath, ...arguments_], {
        cwd: app,
        env: connected.env,
      });
    }
    await runCli(connected, ['app', 'lint', '--dir', app]);
    await smokePreview(connected, ['--dir', app], checkStarterPreview);
    await smokePreview(
      connected,
      ['--file', await bundleStarter(connected, app)],
      checkBundlePreview
    );

    const file = join(app, 'index.tsx');
    await Bun.write(file, FILE_PREVIEW_SOURCE);
    const exitCode = await smokePreview(
      connected,
      ['--file', file],
      checkFilePreview
    );
    if (exitCode !== 0) {
      throw new Error(`File preview exited with ${exitCode} after SIGTERM.`);
    }
  } finally {
    await lakehouse.stop(true);
  }
}

async function bundleStarter(cli: CliRunner, app: string): Promise<string> {
  const file = join(app, 'bundle.tsx');
  await runCli(cli, ['app', 'bundle', '--dir', app, '--out', file]);
  return file;
}

const LAKEHOUSE_USERNAME = 'preview-user';
const LAKEHOUSE_PASSWORD = 'preview-smoke-secret';

function serveFakeLakehouse(): Bun.Server<undefined> {
  const authorization = `Basic ${btoa(`${LAKEHOUSE_USERNAME}:${LAKEHOUSE_PASSWORD}`)}`;
  return Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      if (request.headers.get('authorization') !== authorization) {
        return new Response('Unauthorized', { status: 401 });
      }
      const { statement } = (await request.json()) as { statement: string };
      return new Response(
        statement === 'SELECT 1 AS connection_check'
          ? '{"query_id":"smoke"}\n[{"name":"connection_check","type":"INTEGER"}]\n[1]'
          : '{"query_id":"smoke"}\n[{"name":"group_name","type":"VARCHAR"},{"name":"sample_count","type":"BIGINT"}]\n["Alpha",2000]',
        { headers: { 'content-type': 'application/x-ndjson' } }
      );
    },
  });
}

const FILE_PREVIEW_SOURCE = `import { defineDataApp as declareApp } from "@altertable/data-app";
import { mountDataApp } from "@altertable/data-app-react";
const app = declareApp({ title: "File preview smoke", description: "Smoke test", scope: { organization: "Test", environment: "test" }, queries: { connection: { statement: "SELECT 1 AS connection_check", params: {}, projections: { connection_check: { type: "number" } } } } });
function View() { return <p>File preview smoke</p>; }
mountDataApp({ app, component: View });`;

async function checkStarterPreview(url: string): Promise<void> {
  await waitUntilServing(`${url}/`);
  await checkFirstValue(
    url,
    '/api/query/sampleCountsByGroup',
    { limit: 1, params: { groupName: 'all' } },
    'Alpha'
  );
}

async function checkBundlePreview(url: string): Promise<void> {
  await waitUntilServing(`${url}/bundle.js`);
  await checkFirstValue(
    url,
    '/api/query',
    { queryId: 'sampleCountsByGroup', limit: 1, params: { groupName: 'all' } },
    'Alpha'
  );
}

async function checkFilePreview(url: string): Promise<void> {
  await waitUntilServing(`${url}/bundle.js`);
  const bundle = await fetch(`${url}/bundle.js`, {
    signal: AbortSignal.timeout(5000),
  });
  if (!(await bundle.text()).includes('File preview smoke')) {
    throw new Error('File preview did not bundle the app.');
  }
  await checkFirstValue(
    url,
    '/api/query',
    { queryId: 'connection', limit: 1, params: {} },
    1
  );
}

/** Runs `check` against a live `app dev`, stops it, and returns its exit code. */
async function smokePreview(
  cli: CliRunner,
  target: string[],
  check: (url: string) => Promise<void>
): Promise<number> {
  const port = await findFreePort();
  const url = `http://127.0.0.1:${port}`;
  const child = Bun.spawn(
    [...cli.command, 'app', 'dev', ...target, '--port', String(port)],
    { cwd: cli.directory, env: cli.env, stdout: 'pipe', stderr: 'pipe' }
  );
  const output = Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  const exitedEarly = child.exited.then(code => {
    throw new Error(`Preview exited early with ${code}.`);
  });
  let failure: unknown;
  try {
    await Promise.race([check(url), exitedEarly]);
  } catch (error) {
    failure = error;
  } finally {
    await stopPreview(child);
  }
  const [stdout, stderr] = await withTimeout(
    output,
    5000,
    'Preview output did not close.'
  );
  if (failure) {
    throw new Error(
      `Packaged preview failed: ${errorMessage(failure)}\n${stderr}\n${stdout}`
    );
  }
  if (await isServing(url)) {
    throw new Error('Preview is still serving after shutdown.');
  }
  return await child.exited;
}

async function findFreePort(): Promise<number> {
  const reservation = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () => new Response(),
  });
  const { port } = reservation;
  await reservation.stop(true);
  return port!;
}

async function stopPreview(child: Bun.Subprocess): Promise<void> {
  child.kill('SIGTERM');
  try {
    await withTimeout(child.exited, 5000, 'Preview did not stop.');
  } catch (error) {
    child.kill('SIGKILL');
    await withTimeout(child.exited, 5000, 'Preview could not be killed.');
    throw error;
  }
}

async function waitUntilServing(url: string): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(1000),
    }).catch(() => undefined);
    await response?.text().catch(() => undefined);
    if (response?.ok) return;
    await Bun.sleep(50);
  }
  throw new Error('Preview did not start.');
}

async function checkFirstValue(
  url: string,
  path: string,
  body: Record<string, unknown>,
  expected: unknown
): Promise<void> {
  const response = await fetch(`${url}${path}`, {
    signal: AbortSignal.timeout(5000),
    method: 'POST',
    headers: { origin: url, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`Preview SQL failed (${response.status}).`);
  }
  const { rows } = (await response.json()) as { rows?: unknown[][] };
  if (rows?.[0]?.[0] !== expected) {
    throw new Error('Preview did not return the lakehouse query result.');
  }
}

/** Only a refused connection proves the server is gone; a hang is a failure. */
async function isServing(url: string): Promise<boolean> {
  try {
    await (await fetch(url, { signal: AbortSignal.timeout(1000) })).text();
    return true;
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') throw error;
    return false;
  }
}

async function withTimeout<T>(
  promise: Promise<T>,
  milliseconds: number,
  message: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), milliseconds);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
