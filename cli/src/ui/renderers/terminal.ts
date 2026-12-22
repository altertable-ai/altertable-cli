import {
  span,
  type DisplayBlock,
  type DisplayDocument,
  type DisplayRow,
  type TreeNode,
  type TreeView,
} from '@/ui/document.ts';
import { renderDisplayText } from '@/ui/terminal/styles.ts';
import { renderFixedTable } from '@/ui/terminal/table.ts';

export function renderDocumentText(document: DisplayDocument): string {
  return document.sections
    .map(section => section.blocks.flatMap(renderBlock).join('\n'))
    .join('\n\n');
}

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
      block.table.rows,
      block.table.columns,
      block.table.emptyMessage,
      block.table.options
    ).split('\n');
  }
  return renderRows(block.rows, block.labelWidth);
}

const TREE_LAST_BRANCH = '└── ';

export function renderTreeText(view: TreeView): string {
  const title = view.title ? [renderDisplayText(view.title)] : [];
  const nodes =
    view.children.length > 0
      ? view.children
      : [{ label: view.emptyLabel ?? '<empty>' }];
  return [...title, ...renderTreeNodes(nodes, '')].join('\n');
}

function renderTreeNodes(nodes: readonly TreeNode[], prefix: string): string[] {
  return nodes.flatMap((node, index) => {
    const isLast = index === nodes.length - 1;
    const childPrefix = `${prefix}${isLast ? '    ' : '│   '}`;
    const line = `${prefix}${isLast ? TREE_LAST_BRANCH : '├── '}${renderDisplayText(node.label)}`;
    if (node.children?.length) {
      return [line, ...renderTreeNodes(node.children, childPrefix)];
    }
    return node.emptyLabel
      ? [
          line,
          `${childPrefix}${TREE_LAST_BRANCH}${renderDisplayText(node.emptyLabel)}`,
        ]
      : [line];
  });
}
