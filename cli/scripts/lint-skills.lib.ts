import { dirname, join, normalize } from 'node:path';

export type SkillFile = { path: string; content: string };

export type SkillIssue = { file: string; line: number; reason: string };

export type SkillLintContext = {
  files: SkillFile[];
  routerPath: string;
  catalogPath: string;
  enforcers: Set<string>;
  pathExists: (path: string) => boolean;
};

const LINE_BUDGETS: Array<{ pattern: RegExp; maxLines: number }> = [
  { pattern: /\/playbooks\/[^/]+\.md$/, maxLines: 30 },
  { pattern: /\/SKILL\.md$/, maxLines: 130 },
];

const MARKDOWN_LINK = /\[[^\]]*\]\(([^)\s]+)\)/g;
const BACKTICKED = /`([^`]+)`/g;

export function lintSkills(context: SkillLintContext): SkillIssue[] {
  return [
    ...context.files.flatMap(checkFrontmatter),
    ...context.files.flatMap(checkLineBudget),
    ...context.files.flatMap(file => checkLinks(file, context.pathExists)),
    ...checkCatalog(context),
    ...checkRouterCoverage(context),
  ];
}

function checkFrontmatter(file: SkillFile): SkillIssue[] {
  if (!file.path.endsWith('/SKILL.md')) return [];

  const directoryName = dirname(file.path).split('/').at(-1);
  const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(file.content)?.[1];
  if (frontmatter === undefined) {
    return [{ file: file.path, line: 1, reason: 'missing frontmatter' }];
  }

  const name = /^name: (.+)$/m.exec(frontmatter)?.[1]?.trim();
  const description = /^description: (.+)$/m.exec(frontmatter)?.[1]?.trim();
  const issues: SkillIssue[] = [];
  if (name !== directoryName) {
    issues.push({
      file: file.path,
      line: 2,
      reason: `frontmatter name "${name ?? ''}" must match directory "${directoryName ?? ''}"`,
    });
  }
  if (!description) {
    issues.push({ file: file.path, line: 3, reason: 'missing description' });
  } else if (description.length > 1024) {
    issues.push({
      file: file.path,
      line: 3,
      reason: 'description is longer than 1024 characters',
    });
  }
  return issues;
}

function checkLineBudget(file: SkillFile): SkillIssue[] {
  const budget = LINE_BUDGETS.find(({ pattern }) => pattern.test(file.path));
  const lineCount = file.content.trimEnd().split('\n').length;
  if (!budget || lineCount <= budget.maxLines) return [];
  return [
    {
      file: file.path,
      line: budget.maxLines + 1,
      reason: `${lineCount} lines exceeds the ${budget.maxLines}-line budget; move detail to a reference file or enforce it with lint`,
    },
  ];
}

function checkLinks(
  file: SkillFile,
  pathExists: (path: string) => boolean
): SkillIssue[] {
  return findAll({ ...file, content: blankCode(file.content) }, MARKDOWN_LINK)
    .filter(({ value }) => !/^[a-z]+:/i.test(value) && !value.startsWith('#'))
    .map(({ value, line }) => ({
      line,
      target: resolveLink(file.path, value),
    }))
    .filter(({ target }) => !pathExists(target))
    .map(({ line, target }) => ({
      file: file.path,
      line,
      reason: `broken link to ${target}`,
    }));
}

function checkCatalog(context: SkillLintContext): SkillIssue[] {
  const catalog = context.files.find(file => file.path === context.catalogPath);
  if (!catalog) {
    return [
      {
        file: context.catalogPath,
        line: 1,
        reason: 'platform catalog missing',
      },
    ];
  }

  const lines = catalog.content.split('\n');
  const header = lines.find(line => line.startsWith('| Concern'));
  const enforcedColumn = header ? splitRow(header).indexOf('Enforced by') : -1;
  if (enforcedColumn === -1) {
    return [
      {
        file: catalog.path,
        line: 1,
        reason: 'catalog table needs an "Enforced by" column',
      },
    ];
  }

  return lines.flatMap((line, index) => {
    if (!line.startsWith('|') || line === header || /^\|[\s|-]+$/.test(line)) {
      return [];
    }
    const cell = splitRow(line)[enforcedColumn] ?? '';
    return [...cell.matchAll(BACKTICKED)]
      .map(match => match[1] ?? '')
      .filter(name => !context.enforcers.has(name))
      .map(name => ({
        file: catalog.path,
        line: index + 1,
        reason: `"Enforced by" names unknown rule or script "${name}"`,
      }));
  });
}

function checkRouterCoverage(context: SkillLintContext): SkillIssue[] {
  const router = context.files.find(file => file.path === context.routerPath);
  if (!router) {
    return [{ file: context.routerPath, line: 1, reason: 'router missing' }];
  }

  const routed = new Set(
    findAll(router, MARKDOWN_LINK).map(({ value }) =>
      resolveLink(router.path, value)
    )
  );
  const playbooks = `${dirname(router.path)}/playbooks/`;
  return context.files
    .filter(file => file.path !== router.path)
    .filter(
      file =>
        file.path.endsWith('/SKILL.md') ||
        file.path.startsWith(playbooks) ||
        file.path === context.catalogPath
    )
    .filter(file => !routed.has(file.path))
    .map(file => ({
      file: file.path,
      line: 1,
      reason: `not reachable from ${router.path}; add it to the router`,
    }));
}

function blankCode(content: string): string {
  const blank = (code: string) => code.replace(/[^\n]/g, ' ');
  return content.replace(/```[\s\S]*?```/g, blank).replace(/`[^`\n]*`/g, blank);
}

function splitRow(line: string): string[] {
  return line
    .split('|')
    .slice(1, -1)
    .map(cell => cell.trim());
}

function resolveLink(fromPath: string, link: string): string {
  const [target = ''] = link.split('#');
  return normalize(join(dirname(fromPath), target));
}

function findAll(
  file: SkillFile,
  pattern: RegExp
): Array<{ value: string; line: number }> {
  return [...file.content.matchAll(pattern)].map(match => ({
    value: match[1] ?? '',
    line: file.content.slice(0, match.index).split('\n').length,
  }));
}

type OxlintConfig = {
  rules?: Record<string, unknown>;
  overrides?: Array<{ rules?: Record<string, unknown> }>;
};

export function collectEnforcers({
  oxlintConfig,
  packageScripts,
}: {
  oxlintConfig: OxlintConfig;
  packageScripts: Record<string, string>;
}): Set<string> {
  const configuredRules = [
    oxlintConfig.rules,
    ...(oxlintConfig.overrides ?? []).map(override => override.rules),
  ].flatMap(rules => Object.keys(rules ?? {}));
  return new Set([...configuredRules, ...Object.keys(packageScripts)]);
}
