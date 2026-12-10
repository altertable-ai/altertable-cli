import { describe, expect, test } from 'bun:test';

import {
  type SkillFile,
  collectEnforcers,
  lintSkills,
} from '@/../scripts/lint-skills.lib.ts';

const ROUTER = '.agents/skills/cli-mode/SKILL.md';
const CATALOG = '.agents/skills/cli-mode/platform.md';
const PLAYBOOK = '.agents/skills/cli-mode/playbooks/bug-fix.md';
const VERIFY = '.agents/skills/verify-cli/SKILL.md';

const router: SkillFile = {
  path: ROUTER,
  content: `---
name: cli-mode
description: Start here.
---

[bug-fix](playbooks/bug-fix.md), the [catalog](platform.md), and [verify-cli](../verify-cli/SKILL.md).
`,
};

function catalog(enforcedBy: string, use = 'sink'): SkillFile {
  return {
    path: CATALOG,
    content: `| Concern | Use | Enforced by |
| ------- | --- | ----------- |
| Output  | ${use} | ${enforcedBy} |
`,
  };
}

const sources: Record<string, string> = {
  'lib/log.ts': 'export function logDebug(message: string): void {}\n',
  'lib/warnings.ts':
    'export type CliWarningCode = "deprecated";\nexport function writeCliWarning() {}\n',
};

const playbook: SkillFile = {
  path: PLAYBOOK,
  content:
    '# Bug fix\n\n1. Verify through [verify-cli](../../verify-cli/SKILL.md).\n',
};
const verify: SkillFile = {
  path: VERIFY,
  content: '---\nname: verify-cli\ndescription: Verify.\n---\n',
};

function lint(skillFiles: SkillFile[]) {
  const files = [...skillFiles, verify];
  const paths = new Set(files.map(file => file.path));
  return lintSkills({
    files,
    routerPath: ROUTER,
    catalogPath: CATALOG,
    verifyPath: VERIFY,
    enforcers: collectEnforcers({
      oxlintConfig: { overrides: [{ rules: { 'no-console': 'error' } }] },
      packageScripts: { 'generate:check': 'bun run generate --check' },
    }),
    pathExists: path => paths.has(path),
    readSource: path => sources[path],
  }).map(issue => `${issue.file}:${issue.line} ${issue.reason}`);
}

describe('lintSkills', () => {
  test('accepts routed files whose enforcers exist', () => {
    expect(
      lint([router, catalog('`no-console`, `generate:check`'), playbook])
    ).toEqual([]);
  });

  test('reports catalog enforcers that are neither rules nor scripts', () => {
    expect(lint([router, catalog('`no-fetch`'), playbook])).toEqual([
      `${CATALOG}:3 "Enforced by" names unknown rule or script "no-fetch"`,
    ]);
  });

  test('accepts APIs that their named file exports', () => {
    const use = '`writeCliWarning` and `CliWarningCode` from `lib/warnings.ts`';
    expect(lint([router, catalog('—', use), playbook])).toEqual([]);
  });

  test('reports APIs that their named file no longer exports', () => {
    const use = '`logWarn` and `logDebug` from `lib/log.ts`';
    expect(lint([router, catalog('—', use), playbook])).toEqual([
      `${CATALOG}:3 "Use" names "logWarn", which "lib/log.ts" does not export`,
    ]);
  });

  test('reports catalog APIs in files that do not exist', () => {
    const use = '`writeHuman` from `lib/missing.ts`';
    expect(lint([router, catalog('—', use), playbook])).toEqual([
      `${CATALOG}:3 "Use" names missing file "lib/missing.ts"`,
    ]);
  });

  test('reports broken links and playbooks the router does not reach', () => {
    const orphan: SkillFile = {
      path: '.agents/skills/cli-mode/playbooks/orphan.md',
      content: 'Change no code. See [missing](missing.md).\n',
    };
    expect(lint([router, catalog('—'), playbook, orphan])).toEqual([
      `${orphan.path}:1 broken link to .agents/skills/cli-mode/playbooks/missing.md`,
      `${orphan.path}:1 not reachable from ${ROUTER}; add it to the router`,
    ]);
  });

  test('requires playbooks that change code to end with verification', () => {
    const unverified: SkillFile = {
      path: '.agents/skills/cli-mode/playbooks/refactor.md',
      content: '# Refactor\n\n1. Move callers.\n',
    };
    const readOnly: SkillFile = {
      path: '.agents/skills/cli-mode/playbooks/investigation.md',
      content: '# Investigation\n\nChange no code unless the user asks.\n',
    };
    const routed: SkillFile = {
      ...router,
      content: `${router.content}[refactor](playbooks/refactor.md) [investigation](playbooks/investigation.md)\n`,
    };
    expect(
      lint([routed, catalog('—'), playbook, unverified, readOnly])
    ).toEqual([
      `${unverified.path}:3 playbook changes code but never links ${VERIFY}; end it with that step, or say "Change no code"`,
    ]);
  });

  test('requires the frontmatter name to match the skill directory', () => {
    const misnamed: SkillFile = {
      path: '.agents/skills/cli-output/SKILL.md',
      content: '---\nname: output\ndescription: Output.\n---\n',
    };
    const routed: SkillFile = {
      ...router,
      content: `${router.content}[output](../cli-output/SKILL.md)\n`,
    };
    expect(lint([routed, catalog('—'), playbook, misnamed])).toEqual([
      `${misnamed.path}:2 frontmatter name "output" must match directory "cli-output"`,
    ]);
  });
});
