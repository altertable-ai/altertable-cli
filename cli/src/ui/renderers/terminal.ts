import {
  span,
  type DisplayBlock,
  type DisplayDocument,
  type DisplayRow,
  type DisplaySection,
} from '@/ui/document.ts';
import type { TreeNode, TreeView } from '@/ui/layouts/tree.ts';
import { renderDisplayText } from '@/ui/terminal/styles.ts';
import { renderFixedTable } from '@/ui/terminal/table.ts';

export const TERMINAL_INDENT = '  ';
const LABEL_WIDTH = 17;
const NESTED_LABEL_WIDTH = 14;

export function renderRows(
  rows: readonly DisplayRow[],
  labelWidth = LABEL_WIDTH
): string[] {
  return rows.map(row => {
    const nested = row.level === 1;
    const indent = nested ? TERMINAL_INDENT.repeat(2) : TERMINAL_INDENT;
    const label = row.label.padEnd(nested ? NESTED_LABEL_WIDTH : labelWidth);
    return `${indent}${renderDisplayText([span(label, 'muted')])} ${renderDisplayText(row.value)}`;
  });
}

function renderBlock(block: DisplayBlock): string[] {
  if (block.kind === 'text') {
    return block.lines.map(renderDisplayText);
  }
  if (block.kind === 'table') {
    return renderFixedTable(
      [...block.table.rows],
      [...block.table.columns],
      block.table.emptyMessage,
      block.table.options
    ).split('\n');
  }
  return renderRows(block.rows, block.labelWidth);
}

function renderSection(section: DisplaySection): string[] {
  return section.blocks.flatMap(block => renderBlock(block));
}

export function renderDocument(document: DisplayDocument): string[] {
  return document.sections.flatMap((section, index) => [
    ...(index === 0 ? [] : ['']),
    ...renderSection(section),
  ]);
}

export function renderDocumentText(document: DisplayDocument): string {
  return renderDocument(document).join('\n');
}

const TREE_BRANCH = '├── ';
const TREE_LAST_BRANCH = '└── ';
const TREE_CHILD_PREFIX = '│   ';
const TREE_LAST_CHILD_PREFIX = '    ';

function renderTreeNodes(nodes: readonly TreeNode[], prefix: string): string[] {
  return nodes.flatMap((node, index) => {
    const isLast = index === nodes.length - 1;
    const branch = isLast ? TREE_LAST_BRANCH : TREE_BRANCH;
    const childPrefix = `${prefix}${isLast ? TREE_LAST_CHILD_PREFIX : TREE_CHILD_PREFIX}`;
    const children = node.children ?? [];
    const lines = [`${prefix}${branch}${renderDisplayText(node.label)}`];

    if (children.length > 0) {
      lines.push(...renderTreeNodes(children, childPrefix));
    } else if (node.emptyLabel) {
      lines.push(
        `${childPrefix}${TREE_LAST_BRANCH}${renderDisplayText(node.emptyLabel)}`
      );
    }

    return lines;
  });
}

export function renderTree(view: TreeView): string[] {
  const lines = view.title ? [renderDisplayText(view.title)] : [];

  if (view.children.length === 0) {
    lines.push(
      `${TREE_LAST_BRANCH}${renderDisplayText(view.emptyLabel ?? '<empty>')}`
    );
    return lines;
  }

  lines.push(...renderTreeNodes(view.children, ''));
  return lines;
}

export function renderTreeText(view: TreeView): string {
  return renderTree(view).join('\n');
}
