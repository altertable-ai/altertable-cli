import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const cliRoot = resolve(import.meta.dir, '../../..');
let root = '';
let executable = '';
let app = '';
let binWithBun = '';

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'altertable-standalone-app-test-'));
  executable = join(root, 'altertable');
  app = join(root, 'app');
  binWithBun = join(root, 'bin');
  mkdirSync(binWithBun);
  symlinkSync(process.execPath, join(binWithBun, 'bun'));
  await Bun.write(
    join(app, 'package.json'),
    JSON.stringify({
      scripts: {
        'format:check': 'bun check.ts',
        lint: 'bun check.ts',
        typecheck: 'bun check.ts',
        dev: 'bun check.ts',
        build: 'bun check.ts',
      },
    })
  );
  await Bun.write(join(app, 'check.ts'), 'console.log("app ran on Bun");');

  const build = Bun.spawnSync(
    [
      process.execPath,
      'build',
      '--compile',
      'src/cli.ts',
      '--outfile',
      executable,
    ],
    { cwd: cliRoot, stdout: 'pipe', stderr: 'pipe' }
  );
  if (build.exitCode !== 0) throw new Error(build.stderr.toString());
}, 30_000);

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function runApp(command: string, path: string) {
  const result = Bun.spawnSync([executable, 'app', command, '--dir', app], {
    env: {
      ALTERTABLE_AGENT_MODE: '0',
      ALTERTABLE_CONFIG_HOME: join(root, 'config'),
      ALTERTABLE_NO_UPDATE_CHECK: '1',
      HOME: root,
      PATH: path,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

describe('app commands in a standalone executable', () => {
  test('run app scripts with the Bun on PATH', () => {
    const result = runApp('build', `${binWithBun}:/usr/bin:/bin`);

    expect(result.stdout).toContain('app ran on Bun');
    expect(result.stdout).toContain('Built data app in');
    expect(result.exitCode).toBe(0);
  });

  test.each(['dev', 'lint', 'build'])('%s asks for a missing Bun', command => {
    const result = runApp(command, join(root, 'empty'));

    expect(result.stderr).toContain('Data app commands need Bun on PATH.');
    expect(result.stderr).toContain('https://bun.sh');
    expect(result.exitCode).toBe(10);
  });
});
