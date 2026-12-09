import { describe, expect, test } from 'bun:test';

import {
  type SkillFile,
  collectEnforcers,
  lintSkills,
} from '@/../scripts/lint-skills.lib.ts';

const ROUTER = '.agents/skills/cli-mode/SKILL.md';
const CATALOG = '.agents/skills/cli-mode/platform.md';
const PLAYBOOK = '.agents/skills/cli-mode/playbooks/bug-fix.md';

const router: SkillFile = {
  path: ROUTER,
  content: `---
name: cli-mode
description: Start here.
---

[bug-fix](playbooks/bug-fix.md) and the [catalog](platform.md).
`,
};

function catalog(enforcedBy: string): SkillFile {
  return {
    path: CATALOG,
    content: `| Concern | Use | Enforced by |
| ------- | --- | ----------- |
| Output  | sink | ${enforcedBy} |
`,
  };
}

const playbook: SkillFile = { path: PLAYBOOK, content: '# Bug fix\n' };

function lint(files: SkillFile[]) {
  const paths = new Set(files.map(file => file.path));
  return lintSkills({
    files,
    routerPath: ROUTER,
    catalogPath: CATALOG,
    enforcers: collectEnforcers({
      oxlintConfig: { overrides: [{ rules: { 'no-console': 'error' } }] },
      packageScripts: { 'generate:check': 'bun run generate --check' },
    }),
    pathExists: path => paths.has(path),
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

  test('reports broken links and playbooks the router does not reach', () => {
    const orphan: SkillFile = {
      path: '.agents/skills/cli-mode/playbooks/orphan.md',
      content: 'See [missing](missing.md).\n',
    };
    expect(lint([router, catalog('—'), playbook, orphan])).toEqual([
      `${orphan.path}:1 broken link to .agents/skills/cli-mode/playbooks/missing.md`,
      `${orphan.path}:1 not reachable from ${ROUTER}; add it to the router`,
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
