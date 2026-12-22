import {
  describeCommand,
  visibleCommandDescriptors,
  type CommandArgumentDescriptor,
  type CommandDescriptor,
} from '@/lib/command-descriptor.ts';
import type { Command, CommandFlagScope } from '@/lib/command.ts';
import type { PositionalCompletionKind } from '@/lib/command.ts';

/** What the shells can complete once the typed words name one command. */
export type CompletionContext = {
  /** Command names below the root command, e.g. ["api", "route"]; empty for the root. */
  segments: string[];
  /** Subcommand names and aliases, sorted. */
  subcommands: string[];
  /** The command's own flags, sorted. Formatters add the root flags. */
  flags: CompletionFlag[];
  positionals: CompletionPositional[];
};

export type CompletionFlag = {
  name: string;
  alias?: string;
  description: string;
  values: string[];
  takesValue: boolean;
  scope: CommandFlagScope;
};

export type CompletionPositional = {
  completion: PositionalCompletionKind;
  values: string[];
};

export type CompletionSpec = {
  root: CompletionContext;
  /** Every other visible command, each under its name and its aliases. */
  commands: CompletionContext[];
};

/** Static completion spec projected from the normalized command descriptor. */
export function buildCompletionSpec(command: Command): CompletionSpec {
  const [root, ...commands] = completionContexts(describeCommand(command), []);
  return { root: root!, commands };
}

function completionContexts(
  descriptor: CommandDescriptor,
  segments: string[]
): CompletionContext[] {
  const children = visibleCommandDescriptors(descriptor.subcommands)
    .flatMap(child =>
      [child.key, ...child.metadata.aliases].map(name => ({ name, child }))
    )
    .sort((left, right) => left.name.localeCompare(right.name));
  return [
    {
      segments,
      subcommands: children.map(({ name }) => name),
      flags: descriptor.arguments
        .filter(argument => argument.type !== 'positional')
        .map(completionFlag)
        .sort((left, right) => left.name.localeCompare(right.name)),
      positionals: descriptor.arguments
        .filter(argument => argument.type === 'positional')
        .map(argument => ({
          completion: argument.positionalCompletion ?? 'freeform',
          values: argument.values,
        })),
    },
    ...children.flatMap(({ name, child }) =>
      completionContexts(child, [...segments, name])
    ),
  ];
}

function completionFlag(argument: CommandArgumentDescriptor): CompletionFlag {
  return {
    name: argument.name,
    alias: argument.aliases[0],
    description: argument.description,
    values: argument.values,
    takesValue: argument.type !== 'boolean',
    scope: argument.scope,
  };
}
