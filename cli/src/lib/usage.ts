import {
  aliasFlagToken,
  describeCommand,
  visibleCommandDescriptors,
  type CommandArgumentDescriptor,
  type CommandDescriptor,
} from '@/lib/command-descriptor.ts';
import type { CommandSelection } from '@/lib/command-parser.ts';
import { ALTERTABLE_COMMAND_GROUPS, type Command } from '@/lib/command.ts';
import { readEnv } from '@/lib/env.ts';
import { getOutputSink } from '@/lib/runtime.ts';
import { span, type DisplaySpan } from '@/ui/document.ts';
import {
  getVisibleTextWidth,
  renderDisplayText,
} from '@/ui/terminal/styles.ts';

export function showAltertableUsage(
  selection: CommandSelection,
  root: Command
): void {
  const sink = getOutputSink();
  if (sink.json) {
    sink.writeJson(buildStructuredHelp(selection, root));
    return;
  }
  sink.writeHuman(`${renderAltertableUsage(selection)}\n`);
}

export function showCommandExamples(command: Command): void {
  const examples = command.metadata?.examples ?? [];
  if (examples.length === 0) return;
  console.error(
    [
      renderDisplayText([span('EXAMPLES', 'heading')]),
      '',
      ...examples.map(example => `  ${renderHighlightedCommands(example)}`),
      '',
    ].join('\n')
  );
}

type StructuredArgument = {
  name: string;
  aliases: string[];
  type: string;
  required: boolean;
  description: string;
  default?: unknown;
  values?: string[];
  scope: CommandArgumentDescriptor['scope'];
  repeatable?: boolean;
};

export type StructuredHelp = {
  command: string;
  description: string;
  usage: string[];
  aliases: string[];
  arguments: StructuredArgument[];
  options: StructuredArgument[];
  subcommands: Array<{ name: string; aliases: string[]; description: string }>;
  global_options: StructuredArgument[];
  examples: string[];
};

export function buildStructuredHelp(
  { command, commandPath }: CommandSelection,
  root: Command
): StructuredHelp {
  const descriptor = describeCommand(command);
  const { metadata } = descriptor;
  const isRootCommand = commandPath.length === 0;
  const entries = descriptor.arguments.map(structuredArgument);

  return {
    command: commandName(commandPath),
    description: metadata.description,
    usage: usageVariants(descriptor, commandPath),
    aliases: metadata.aliases,
    arguments: entries.filter(entry => entry.type === 'positional'),
    options: isRootCommand
      ? []
      : entries.filter(entry => entry.type !== 'positional'),
    subcommands: visibleCommandDescriptors(descriptor.subcommands).map(
      ({ key, metadata: subcommandMetadata }) => ({
        name: key,
        aliases: subcommandMetadata.aliases,
        description: subcommandMetadata.description,
      })
    ),
    global_options: describeCommand(root)
      .arguments.filter(
        argument => isRootCommand || argument.scope === 'global'
      )
      .map(structuredArgument),
    examples: metadata.examples,
  };
}

function structuredArgument(
  argument: CommandArgumentDescriptor
): StructuredArgument {
  return {
    name: argument.name,
    aliases: argument.aliases,
    type: argument.type,
    required: argument.required,
    description: argument.description,
    scope: argument.scope,
    ...(argument.repeatable ? { repeatable: true } : {}),
    ...(argument.default !== undefined ? { default: argument.default } : {}),
    ...(argument.values.length > 0 ? { values: argument.values } : {}),
  };
}

export function renderAltertableUsage({
  command,
  commandPath,
}: CommandSelection): string {
  const descriptor = describeCommand(command);
  const { description, examples } = descriptor.metadata;
  return [
    ...(description ? wrapHelpText(description, getHelpTerminalWidth()) : []),
    ...formatHelpSection(
      'Usage',
      usageVariants(descriptor, commandPath).map(usage => HELP_INDENT + usage)
    ),
    ...(commandPath.length === 0
      ? rootUsageSections(descriptor)
      : commandUsageSections(descriptor, commandPath)),
    ...formatHelpSection(
      'Examples',
      examples.flatMap(example =>
        formatHelpParagraph(example, HELP_INDENT).map(renderHighlightedCommands)
      )
    ),
  ].join('\n');
}

function commandUsageSections(
  descriptor: CommandDescriptor,
  commandPath: readonly string[]
): string[] {
  const positionals = descriptor.arguments.filter(
    argument => argument.type === 'positional'
  );
  const options = descriptor.arguments.filter(
    argument => argument.type !== 'positional'
  );
  const subcommands = visibleCommandDescriptors(descriptor.subcommands);
  return [
    ...formatHelpSection(
      'Arguments',
      formatHelpEntries(positionals.map(argumentEntry))
    ),
    ...formatHelpSection(
      'Options',
      formatHelpEntries(options.map(argumentEntry))
    ),
    ...formatHelpSection(
      'Commands',
      formatHelpEntries(subcommands.map(commandEntry))
    ),
    ...(subcommands.length > 0
      ? ['', ...formatHelpGuidance(commandName(commandPath))]
      : []),
  ];
}

function rootUsageSections(descriptor: CommandDescriptor): string[] {
  const commands = visibleCommandDescriptors(descriptor.subcommands);
  const commandGroups = ALTERTABLE_COMMAND_GROUPS.map(({ id, title }) => ({
    title,
    commands: commands.filter(command => command.metadata.commandGroup === id),
  })).filter(group => group.commands.length > 0);
  function flagEntries(rootOnly: boolean): HelpEntry[] {
    return descriptor.arguments
      .filter(argument => (argument.scope === 'root-only') === rootOnly)
      .map(argumentEntry);
  }
  return [
    ...formatHelpSection(
      'Commands',
      commandGroups.flatMap((group, index) => [
        ...(index > 0 ? [''] : []),
        `${HELP_INDENT}${renderDisplayText([span(group.title, 'muted')])}`,
        ...formatHelpEntries(
          group.commands.map(({ key, metadata }) => ({
            label: key,
            description: metadata.description,
          }))
        ),
      ])
    ),
    '',
    ...formatHelpGuidance('altertable'),
    ...formatHelpSection('Root options', formatHelpEntries(flagEntries(true))),
    ...formatHelpSection('Global flags', formatHelpEntries(flagEntries(false))),
  ];
}

function commandName(commandPath: readonly string[]): string {
  return ['altertable', ...commandPath].join(' ');
}

function usageVariants(
  { arguments: commandArguments, metadata, subcommands }: CommandDescriptor,
  commandPath: readonly string[]
): string[] {
  const name = commandName(commandPath);
  if (commandPath.length === 0) return [`${name} <command> [flags]`];

  const positionals = commandArguments
    .filter(argument => argument.type === 'positional')
    .map(argument => {
      const label = positionalLabel(argument);
      return argument.required ? `<${label}>` : `[${label}]`;
    });
  const hasOptions = positionals.length < commandArguments.length;
  const subcommandNames = visibleCommandDescriptors(subcommands)
    .map(({ key }) => key)
    .join('|');
  return [
    ...(metadata.invocations.includes('direct')
      ? [[name, ...(hasOptions ? ['[flags]'] : []), ...positionals].join(' ')]
      : []),
    ...(metadata.invocations.includes('subcommand') && subcommandNames
      ? [`${name} ${subcommandNames}`]
      : []),
  ];
}

type HelpEntry = {
  label: string;
  description: string;
};

function commandEntry({ key, metadata }: CommandDescriptor): HelpEntry {
  return {
    label: [key, ...metadata.aliases].join(', '),
    description: metadata.description,
  };
}

function argumentEntry(argument: CommandArgumentDescriptor): HelpEntry {
  return {
    label:
      argument.type === 'positional'
        ? positionalLabel(argument)
        : flagLabel(argument),
    description: [
      argument.description,
      ...(argument.required ? ['(Required)'] : []),
      ...(argument.repeatable ? ['(Repeatable)'] : []),
      ...(argument.default !== undefined
        ? [`(Default: ${argument.default})`]
        : []),
    ].join(' '),
  };
}

function valueHint(argument: CommandArgumentDescriptor): string | undefined {
  if (argument.values.length > 0)
    return argument.valueHint ?? argument.values.join('|');
  if (argument.type === 'string') {
    return argument.valueHint ?? argument.name;
  }
  return undefined;
}

function flagLabel(argument: CommandArgumentDescriptor): string {
  const aliases = argument.aliases.map(aliasFlagToken);
  const longFlag = `--${argument.name}`;
  const hint = valueHint(argument);
  const value = hint ? ` <${hint}>` : '';
  return [...aliases, `${longFlag}${value}`].join(', ');
}

function positionalLabel(argument: CommandArgumentDescriptor): string {
  return (
    argument.valueHint ??
    (argument.values.length > 0 ? argument.values.join('|') : argument.name)
  ).toUpperCase();
}

const HELP_INDENT = '    ';
const HELP_COLUMN_GAP = '  ';
const HELP_MIN_DESCRIPTION_WIDTH = 16;
const HELP_FALLBACK_TERMINAL_WIDTH = 68;

/** A titled block set off by a blank line, or nothing when it has no content. */
function formatHelpSection(title: string, lines: readonly string[]): string[] {
  return lines.length === 0
    ? []
    : ['', `  ${renderDisplayText([span(title, 'strong')])}`, ...lines];
}

function formatHelpEntries(entries: readonly HelpEntry[]): string[] {
  const labelWidth = Math.max(
    ...entries.map(entry => getVisibleTextWidth(entry.label)),
    0
  );
  const descriptionColumn =
    HELP_INDENT.length + labelWidth + HELP_COLUMN_GAP.length;
  const terminalWidth = getHelpTerminalWidth();
  const descriptionWidth = terminalWidth - descriptionColumn;
  const stacked = descriptionWidth < HELP_MIN_DESCRIPTION_WIDTH;

  return entries.flatMap(({ label, description }) => {
    const availableWidth = Math.max(
      1,
      stacked ? terminalWidth - HELP_INDENT.length : descriptionWidth
    );
    const wrappedDescription = wrapHelpText(description, availableWidth);
    if (stacked) {
      const wrappedLabel = wrapHelpText(label, availableWidth);
      return [
        ...wrappedLabel.map(
          line => `${HELP_INDENT}${renderDisplayText([span(line, 'accent')])}`
        ),
        ...wrappedDescription.map(line => `${HELP_INDENT}${line}`),
      ];
    }

    return wrappedDescription.map((line, index) => {
      if (index === 0) {
        return `${HELP_INDENT}${renderDisplayText([span(label.padEnd(labelWidth), 'accent')])}${HELP_COLUMN_GAP}${line}`;
      }
      return `${' '.repeat(descriptionColumn)}${line}`;
    });
  });
}

function formatHelpGuidance(commandName: string): string[] {
  const invocation = `${commandName} <command> --help`;
  const guidance = `Use ${invocation} for more information about a command.`;
  return formatHelpParagraph(guidance, HELP_INDENT).map(line => {
    const invocationStart = line.indexOf(invocation);
    if (invocationStart === -1) {
      return line;
    }
    return renderDisplayText([
      span(line.slice(0, invocationStart)),
      span(invocation, 'accent'),
      span(line.slice(invocationStart + invocation.length)),
    ]);
  });
}

function formatHelpParagraph(text: string, indent: string): string[] {
  const width = Math.max(1, getHelpTerminalWidth() - indent.length);
  return wrapHelpText(text, width).map(line => `${indent}${line}`);
}

function wrapHelpText(text: string, maxWidth: number): string[] {
  maxWidth = Math.max(1, maxWidth);
  const normalizedText = text.trim().replace(/\s+/g, ' ');
  if (normalizedText.length === 0) {
    return [''];
  }

  const lines: string[] = [];
  let currentLine = '';
  for (const word of normalizedText.split(' ')) {
    if (getVisibleTextWidth(word) > maxWidth) {
      if (currentLine.length > 0) {
        lines.push(currentLine);
        currentLine = '';
      }
      let remainingWord = word;
      while (getVisibleTextWidth(remainingWord) > maxWidth) {
        let splitAt = maxWidth;
        while (
          splitAt > 1 &&
          getVisibleTextWidth(remainingWord.slice(0, splitAt)) > maxWidth
        ) {
          splitAt -= 1;
        }
        lines.push(remainingWord.slice(0, splitAt));
        remainingWord = remainingWord.slice(splitAt);
      }
      currentLine = remainingWord;
      continue;
    }

    const candidate =
      currentLine.length === 0 ? word : `${currentLine} ${word}`;
    if (currentLine.length > 0 && getVisibleTextWidth(candidate) > maxWidth) {
      lines.push(currentLine);
      currentLine = word;
    } else {
      currentLine = candidate;
    }
  }
  if (currentLine.length > 0) {
    lines.push(currentLine);
  }
  return lines;
}

function getHelpTerminalWidth(): number {
  const columns = globalThis.process?.stdout?.columns;
  if (typeof columns === 'number' && columns > 0) {
    return columns;
  }

  const environmentColumns = Number.parseInt(readEnv('COLUMNS') ?? '', 10);
  return Number.isFinite(environmentColumns) && environmentColumns > 0
    ? environmentColumns
    : HELP_FALLBACK_TERMINAL_WIDTH;
}

const COMMAND_PATTERN = /altertable(?:\s+[^\s'",]+)*/g;

function renderHighlightedCommands(text: string): string {
  const spans: DisplaySpan[] = [];
  let offset = 0;
  for (const match of text.matchAll(COMMAND_PATTERN)) {
    const index = match.index ?? 0;
    spans.push(span(text.slice(offset, index)), span(match[0], 'accent'));
    offset = index + match[0].length;
  }
  spans.push(span(text.slice(offset)));
  return renderDisplayText(spans);
}
