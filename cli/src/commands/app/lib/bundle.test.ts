import { afterEach, beforeEach, expect, test } from 'bun:test';
import { rejects } from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { extractDataAppManifest } from '@altertable/data-app-manifest';

import { bundleApp } from '@/commands/app/lib/bundle.ts';
import {
  dataAppDirectory,
  readDataAppPayload,
} from '@/commands/app/lib/distribution-source.ts';
import { createAppFiles } from '@/commands/app/lib/distribution.ts';
import { brightfold } from '@/test-utils/world.ts';

const starterFiles = createAppFiles(await readDataAppPayload(), {
  name: 'whiteboard-pulse',
  title: 'Whiteboard pulse',
  scope: {
    organization: brightfold.organization.name,
    environment: 'production',
  },
});

// Every specifier the hosted bundler accepts.
const HOSTED_IMPORTS = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@altertable/data-app',
  '@altertable/data-app/appearance',
  '@altertable/data-app/client',
  '@altertable/data-app/config',
  '@altertable/data-app/contract',
  '@altertable/data-app/format',
  '@altertable/data-app-react',
  '@altertable/data-app-react/ui',
];

const LARGE_IMAGE = Buffer.alloc(300_000, 'large image');
const SMALL_IMAGE = Buffer.from('small image');

let directories: string[];
let directory: string;
let previousNodeEnv: string | undefined;

beforeEach(async () => {
  previousNodeEnv = process.env.NODE_ENV;
  directories = [];
  directory = await createProject();
});
afterEach(async () => {
  if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = previousNodeEnv;
  for (const path of directories) {
    await rm(path, { recursive: true, force: true });
  }
});

/** A starter project whose node_modules accepts extra fixture packages. */
async function createProject(): Promise<string> {
  const project = await mkdtemp(join(tmpdir(), 'app-bundle-'));
  directories.push(project);
  await writeProject(project, starterFiles);
  const installed = join(dataAppDirectory, 'starter/node_modules');
  await mkdir(join(project, 'node_modules'));
  for (const name of await readdir(installed)) {
    await symlink(join(installed, name), join(project, 'node_modules', name));
  }
  return project;
}

async function writeProject(
  project: string,
  files: Record<string, string | Buffer>
): Promise<void> {
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(project, name)), { recursive: true });
    await writeFile(join(project, name), content);
  }
}

function importsOf(source: string): string[] {
  const imports = new Bun.Transpiler({ loader: 'js' }).scanImports(source);
  return [...new Set(imports.map(({ path }) => path))];
}

function expectHostedSource(source: string): void {
  expect(source).toStartWith('// @ts-nocheck\n');
  expect(HOSTED_IMPORTS).toEqual(expect.arrayContaining(importsOf(source)));
  expect(extractDataAppManifest(source)).toEqual(
    extractDataAppManifest(starterFiles['app.ts']!)
  );
}

const ASSETS_APP = {
  'src/main.tsx': `import { mountDataApp } from '@altertable/data-app-react';
import { lazy, Suspense } from 'react';
import { useCount } from 'cjs-hooks';
import umd from 'umd-widget';
import { dataApp } from '#config';
import large from './large.png';
import styles from './card.module.css';
import 'styled-package/index.css';
const Report = lazy(() => import('#app/Report.tsx'));
function App() {
  return <Suspense><img src={large} className={styles.card} />{useCount()}<umd.Widget /><Report /></Suspense>;
}
mountDataApp({ app: dataApp, component: App });`,
  // Reaches app.ts through import(), which makes a bundler defer the module.
  'src/Report.tsx': `import { dataApp } from '#config';
export default function Report() { return <h2>{dataApp.title}</h2>; }`,
  'src/index.html': `<link rel="icon" href="./favicon.svg"><link rel="stylesheet" href="./linked.css"><script type="module" src="./main.tsx"></script>`,
  'src/linked.css': '/* url(./not-a-file.png) */ .linked { color: teal; }',
  'src/card.module.css': `.card { background: url(./large.png); mask: url('small.png'); clip-path: url(#clip); }`,
  'src/large.png': LARGE_IMAGE,
  'src/small.png': SMALL_IMAGE,
  'node_modules/styled-package/package.json': '{"name":"styled-package"}',
  'node_modules/styled-package/index.css':
    '@import "./theme.css"; .packaged { color: plum; }',
  'node_modules/styled-package/theme.css': '.theme { color: olive; }',
  'node_modules/cjs-hooks/package.json': '{"name":"cjs-hooks"}',
  'node_modules/cjs-hooks/index.js': `const React = require('react');
if (process.env.NODE_ENV !== 'production') exports.warn = () => 'development only';
exports.useCount = () => React.useState(1)[0];`,
  'node_modules/umd-widget/package.json': '{"name":"umd-widget"}',
  'node_modules/umd-widget/index.js': `(function (root, factory) {
  if (typeof exports === 'object') module.exports = factory(require('react'));
  else root.Widget = factory(root.React);
})(this, function (React) { return { Widget: () => React.createElement('b', null, 'umd widget') }; });`,
};

test('bundles the starter into source that a hosted app accepts', async () => {
  const source = await bundleApp(directory);
  expectHostedSource(source);
  expect(source).toContain('mountDataApp({ app: dataApp, component: App });');
});

test('inlines packages, stylesheets, images, and lazy modules', async () => {
  await writeProject(directory, ASSETS_APP);
  const source = await bundleApp(directory);

  expectHostedSource(source);
  const large = `data:image/png;base64,${LARGE_IMAGE.toString('base64')}`;
  expect(source.split(large)).toHaveLength(3);
  expect(source).toContain(
    `data:image/png;base64,${SMALL_IMAGE.toString('base64')}`
  );
  for (const text of ['.linked', '.packaged', '.theme', 'umd widget', '#clip'])
    expect(source).toContain(text);
  expect(source).not.toMatch(/large-\w+\.png|__require|development only/);
});

test('gives the same source for every checkout and environment', async () => {
  await writeProject(directory, ASSETS_APP);
  process.env.NODE_ENV = 'production';
  const source = await bundleApp(directory);

  const checkout = await createProject();
  await writeProject(checkout, ASSETS_APP);
  process.env.NODE_ENV = 'development';
  expect(await bundleApp(checkout)).toBe(source);
  expect(source).not.toContain(tmpdir());
});

test.each([
  ['@altertable/data-app-bun', /cannot run in a hosted data app/],
  ['https://esm.sh/lodash', /https:\/\/esm\.sh\/lodash/],
  ['./missing.ts', /missing\.ts/],
])('rejects an import of %s', async (specifier, message) => {
  await writeProject(directory, {
    'src/main.tsx': `import * as value from '${specifier}'; console.log(value);`,
  });
  await rejects(bundleApp(directory), message);
});

test('names the stylesheet that refers to a missing file', async () => {
  await writeProject(directory, {
    'src/main.tsx': `import './style.css';`,
    'src/style.css': '.logo { background: url(./missing.png); }',
  });
  await rejects(
    bundleApp(directory),
    /style\.css.*\.\/missing\.png|\.\/missing\.png.*style\.css/
  );
});

test('requires the page that loads the app', async () => {
  await rm(join(directory, 'src/index.html'));
  await rejects(bundleApp(directory), /src\/index\.html/);
});

const PAGE_SCRIPT = '<script type="module" src="./main.tsx"></script>';

test('keeps the styles of the page in cascade order', async () => {
  await writeProject(directory, {
    'src/index.html': `<link rel="stylesheet" href="https://fonts.test/css?family=Inter&amp;display=swap">
<style media="print">.inline { background: url(./small.png); }</style>
<link rel="stylesheet" href="./linked.css">${PAGE_SCRIPT}
<noscript><p>Needs JavaScript</p></noscript><div id="root"><p>Loading</p></div>`,
    'src/linked.css': '.linked { color: teal; }',
    'src/small.png': SMALL_IMAGE,
  });
  const source = await bundleApp(directory);

  expectHostedSource(source);
  const styles = [
    String.raw`@import \"https://fonts.test/css?family=Inter&display=swap\";`,
    `.inline { background: url(\\"data:image/png;base64,${SMALL_IMAGE.toString('base64')}\\"); }`,
    'style.media = "print";',
    '.linked {',
  ].map(text => source.indexOf(text));
  expect(styles).not.toContain(-1);
  expect(styles).toEqual(styles.toSorted((a, b) => a - b));
});

test.each([
  ['<script>window.setting = 1;</script>', /inline or remote script/],
  ['<script src="https://cdn.test/a.js"></script>', /inline or remote script/],
  ['<div id="portal"></div>', /<div> outside #root/],
  ['<div id="root" class="dark"></div>', /"class" on <div>/],
])(
  'rejects page content that a hosted app loses: %s',
  async (html, message) => {
    await writeProject(directory, { 'src/index.html': html + PAGE_SCRIPT });
    await rejects(bundleApp(directory), message);
  }
);

test.each(['./src/shared.ts', './src/app.css'])(
  'rejects an import of %s in app.ts, which would not be shared with src',
  async specifier => {
    await writeProject(directory, {
      'app.ts': `import '${specifier}';\n${starterFiles['app.ts']}`,
      'src/shared.ts': 'export const shared = {};',
      'src/app.css': '.app { color: teal; }',
    });
    await rejects(bundleApp(directory), /app\.ts cannot import/);
  }
);

test('accepts types that app.ts imports', async () => {
  await writeProject(directory, {
    'app.ts': `import { Shared } from './src/shared.ts';\n${starterFiles['app.ts']}\nexport const shared: Shared = {};`,
    'src/shared.ts': 'export type Shared = object;',
  });
  expectHostedSource(await bundleApp(directory));
});
