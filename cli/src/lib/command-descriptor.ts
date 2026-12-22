import {
  commandArgumentValues,
  declaredArguments,
  type AltertableCommandGroup,
  type Command,
  type CommandArgument,
  type CommandArgumentType,
  type CommandFlagScope,
  type CommandInvocationKind,
  type CommandMetadata,
  type PositionalCompletionKind,
} from '@/lib/command.ts';

export type ResolvedCommandMetadata = {
  name?: string;
  description: string;
  aliases: string[];
  examples: string[];
  hidden: boolean;
  commandGroup?: AltertableCommandGroup;
  invocations: CommandInvocationKind[];
};

export type CommandArgumentDescriptor = {
  name: string;
  aliases: string[];
  type: CommandArgumentType;
  description: string;
  required: boolean;
  requiredExplicitly: boolean;
  repeatable: boolean;
  scope: CommandFlagScope;
  values: string[];
  positionalCompletion?: PositionalCompletionKind;
  valueHint?: string;
  default?: string;
};

/**
 * Resolved command contract shared by help, structured help, completion, and
 * generated documentation. `key` is the name in the parent registry, which
 * `validateCommandDescriptor` keeps equal to `metadata.name`.
 */
export type CommandDescriptor = {
  key: string;
  metadata: ResolvedCommandMetadata;
  arguments: CommandArgumentDescriptor[];
  subcommands: CommandDescriptor[];
};

/** Values declared as one string or a list, as a list. */
export function stringList(
  value: string | readonly string[] | undefined
): string[] {
  if (value === undefined) return [];
  return typeof value === 'string' ? [value] : [...value];
}

/**
 * Single-character aliases are short flags (`-X`); longer ones are additional
 * long flags (`--alias`). Every place that renders or parses an alias — the
 * parser, help, generated docs, shell completions — must agree on this.
 */
export function aliasFlagToken(alias: string): string {
  return alias.length === 1 ? `-${alias}` : `--${alias}`;
}

/** Whether running the command without this argument is a usage error. */
export function isArgumentRequired(argument: CommandArgument): boolean {
  if (argument.directRequired !== undefined) return argument.directRequired;
  if (argument.default !== undefined) return false;
  return argument.type === 'positional'
    ? argument.required !== false
    : argument.required === true;
}

function normalizeCommandMetadata(
  metadata: CommandMetadata | undefined
): ResolvedCommandMetadata {
  return {
    ...(metadata?.name ? { name: metadata.name } : {}),
    description: metadata?.description ?? '',
    aliases: stringList(metadata?.alias),
    examples: stringList(metadata?.examples),
    hidden: metadata?.hidden === true || metadata?.deprecated !== undefined,
    ...(metadata?.commandGroup ? { commandGroup: metadata.commandGroup } : {}),
    invocations: metadata?.invocations ? [...metadata.invocations] : [],
  };
}

function normalizeCommandArgument(
  name: string,
  argument: CommandArgument
): CommandArgumentDescriptor {
  const aliases = stringList(argument.alias);
  const values = [...commandArgumentValues(argument)];

  return {
    name,
    aliases,
    type: argument.type,
    description: argument.description ?? '',
    required: isArgumentRequired(argument),
    requiredExplicitly:
      argument.required !== undefined ||
      argument.directRequired !== undefined ||
      argument.default !== undefined,
    repeatable: argument.repeatable === true,
    scope: argument.flagScope ?? 'command',
    values,
    ...(argument.type === 'positional'
      ? {
          positionalCompletion:
            values.length > 0
              ? ('finite' as const)
              : (argument.completion ?? 'freeform'),
        }
      : {}),
    ...(argument.valueHint ? { valueHint: argument.valueHint } : {}),
    ...(argument.default !== undefined ? { default: argument.default } : {}),
  };
}

export function describeCommand(
  command: Command,
  key = command.metadata?.name ?? ''
): CommandDescriptor {
  const metadata = normalizeCommandMetadata(command.metadata);
  // Deprecated flags are only parsed and warned about; no surface documents them.
  const commandArguments = Object.entries(declaredArguments(command))
    .filter(([, argument]) => argument.deprecated === undefined)
    .map(([name, argument]) => normalizeCommandArgument(name, argument));
  const subcommands = Object.entries(command.subcommands ?? {}).map(
    ([childKey, child]) => describeCommand(child, childKey)
  );

  const invocations =
    metadata.invocations.length > 0
      ? metadata.invocations
      : [
          ...(subcommands.length === 0 ||
          commandArguments.some(argument => argument.type === 'positional')
            ? (['direct'] as const)
            : []),
          ...(subcommands.length > 0 ? (['subcommand'] as const) : []),
        ];

  return {
    key,
    metadata: { ...metadata, invocations },
    arguments: commandArguments,
    subcommands,
  };
}

export function visibleCommandDescriptors(
  descriptors: readonly CommandDescriptor[]
): CommandDescriptor[] {
  return descriptors.filter(descriptor => !descriptor.metadata.hidden);
}

export function validateCommandDescriptor(root: CommandDescriptor): void {
  const errors: string[] = [];

  function visit(
    descriptor: CommandDescriptor,
    path: string[],
    depth: number
  ): void {
    const canonicalName = descriptor.metadata.name;
    const commandPath = [...path, canonicalName ?? descriptor.key];
    const displayPath = commandPath.join(' ');

    if (descriptor.key !== canonicalName) {
      errors.push(
        `${displayPath}: registry key "${descriptor.key}" must match canonical name "${canonicalName ?? ''}"`
      );
    }
    if (
      depth === 1 &&
      !descriptor.metadata.hidden &&
      !descriptor.metadata.commandGroup
    ) {
      errors.push(
        `${displayPath}: visible root command must declare a help group`
      );
    }
    for (const argument of descriptor.arguments) {
      if (argument.type === 'positional' && !argument.requiredExplicitly) {
        errors.push(
          `${displayPath} <${argument.name}>: positional requiredness must be explicit`
        );
      }
    }
    for (const subcommand of descriptor.subcommands) {
      visit(subcommand, commandPath, depth + 1);
    }
  }

  visit(root, [], 0);
  if (errors.length > 0) {
    throw new TypeError(
      `Invalid command descriptor:\n${errors.map(error => `- ${error}`).join('\n')}`
    );
  }
}
