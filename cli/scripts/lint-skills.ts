import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { type SkillFile, lintSkills } from '@/../scripts/lint-skills.lib.ts';

const ROOT = join(import.meta.dir, '../..');
const SKILLS_DIRECTORY = '.agents/skills';

async function main() {
  const paths = await Array.fromAsync(
    new Bun.Glob(`${SKILLS_DIRECTORY}/**/*.md`).scan({ cwd: ROOT })
  );
  const files: SkillFile[] = await Promise.all(
    paths.sort().map(async path => ({
      path,
      content: await readFile(join(ROOT, path), 'utf8'),
    }))
  );
  const issues = lintSkills({
    files,
    routerPath: `${SKILLS_DIRECTORY}/cli-mode/SKILL.md`,
    catalogPath: `${SKILLS_DIRECTORY}/cli-mode/platform.md`,
    verifyPath: `${SKILLS_DIRECTORY}/verify-cli/SKILL.md`,
    pathExists: path => existsSync(join(ROOT, path)),
    readSource: path => {
      const file = join(ROOT, 'cli/src', path);
      return existsSync(file) ? readFileSync(file, 'utf8') : undefined;
    },
  });

  if (issues.length === 0) {
    console.log(`lint:skills: ${files.length} files, no issues found`);
    return;
  }
  console.error(`lint:skills: found ${issues.length} issue(s)\n`);
  for (const issue of issues) {
    console.error(`${issue.file}:${issue.line} ${issue.reason}`);
  }
  process.exitCode = 1;
}

await main();
