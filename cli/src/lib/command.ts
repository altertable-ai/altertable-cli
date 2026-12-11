import type { ExecutionContext } from '@/lib/execution-context.ts';
import type { CliRuntime, OutputSink } from '@/lib/runtime.ts';

export type Resolvable<T> = T | Promise<T> | (() => T | Promise<T>);
export const POSITIONAL_COMPLETION_KINDS = [
  'finite',
  'file',
  'freeform',
] as const;
export type PositionalCompletionKind =
  (typeof POSITIONAL_COMPLETION_KINDS)[number];
export const COMMAND_FLAG_SCOPES = ['root-only', 'global', 'command'] as const;
export type CommandFlagScope = (typeof COMMAND_FLAG_SCOPES)[number];
export type CommandInvocationKind = 'direct' | 'subcommand';
export const COMMAND_ARGUMENT_TYPES = [
  'boolean',
  'string',
  'enum',
  'positional',
] as const;
export type CommandArgumentType = (typeof COMMAND_ARGUMENT_TYPES)[number];

type CommandArgumentFields = {
  type?: CommandArgumentType;
  alias?: string | readonly string[];
  description?: string;
  required?: boolean;
  default?: unknown;
  options?: readonly string[];
  values?: readonly string[];
  completion?: Exclude<PositionalCompletionKind, 'finite'>;
  directRequired?: boolean;
  flagScope?: CommandFlagScope;
  valueHint?: string;
  repeatable?: boolean;
};

/**
 * A deprecated flag stays accepted so existing scripts keep working, is left
 * out of help, completion, and generated docs, and prints a warning on stderr
 * when passed. Only optional flags without a default can be deprecated.
 */
type DeprecatedCommandArgument = Omit<
  CommandArgumentFields,
  'type' | 'required' | 'default' | 'directRequired'
> & {
  type?: Exclude<CommandArgumentType, 'positional'>;
  required?: false;
  default?: undefined;
  directRequired?: undefined;
  /** What to do instead, as a sentence. */
  deprecated: string;
};

export type CommandArgument =
  | (CommandArgumentFields & { deprecated?: undefined })
  | DeprecatedCommandArgument;

export type CommandArguments = Record<string, CommandArgument>;
export const ALTERTABLE_COMMAND_GROUPS = [
  { id: 'platform', title: 'Platform' },
  { id: 'ingest', title: 'Ingest' },
  { id: 'query', title: 'Query' },
] as const;
export type AltertableCommandGroup =
  (typeof ALTERTABLE_COMMAND_GROUPS)[number]['id'];

export type CommandMetadata = {
  name?: string;
  description?: string;
  alias?: string | readonly string[];
  examples?: readonly string[];
  hidden?: boolean;
  /**
   * What to do instead, as a sentence. A deprecated command still runs, is
   * hidden like `hidden`, and prints a warning before running.
   */
  deprecated?: string;
  commandGroup?: AltertableCommandGroup;
  invocations?: readonly CommandInvocationKind[];
};

/** The value the parser stores for an argument once it is present. */
type ParsedArgumentValue<A extends CommandArgument> = A extends {
  type: 'boolean';
}
  ? boolean
  : A extends { repeatable: true }
    ? string[]
    : A extends { type: 'enum'; options: readonly (infer Option)[] }
      ? Option
      : string;

/**
 * Whether the parser guarantees a value before the handler runs: a default
 * fills it, or the parser rejects the invocation without it. Mirrors
 * `applyDefaultsAndValidate` in `command-parser.ts`.
 */
type IsArgumentGuaranteed<A extends CommandArgument> = A extends {
  default: NonNullable<unknown>;
}
  ? true
  : A extends { directRequired: boolean }
    ? A['directRequired']
    : A extends { type: 'positional' }
      ? A extends { required: false }
        ? false
        : true
      : A extends { required: true }
        ? true
        : false;

/**
 * Arguments as the handler receives them, typed from the command's own
 * declaration: reading an undeclared argument is a type error, and an
 * argument the parser does not guarantee is optional.
 */
export type ParsedCommandArguments<
  T extends CommandArguments = CommandArguments,
> = {
  [
    K in keyof T as IsArgumentGuaranteed<T[K]> extends true ? K : never
  ]: ParsedArgumentValue<T[K]>;
} & {
  [
    K in keyof T as IsArgumentGuaranteed<T[K]> extends true ? never : K
  ]?: ParsedArgumentValue<T[K]>;
};

export type CommandRunContext<T extends CommandArguments = CommandArguments> = {
  args: ParsedCommandArguments<T>;
  explicitOptions: ReadonlySet<string>;
  command: Command;
  runtime: CliRuntime;
  sink: OutputSink;
  readonly execution: ExecutionContext;
};

export type CommandRunResult = {
  exitCode: number;
};

export type CommandDefinition<T extends CommandArguments = CommandArguments> = {
  metadata?: Resolvable<CommandMetadata | undefined>;
  args?: Resolvable<T>;
  subcommands?: Resolvable<Record<string, Resolvable<Command>>>;
  /**
   * Values that select direct execution only when they are the command's sole
   * positional operand. Use this for intentional parent/subcommand name collisions
   * (for example a keyword that is both a statement and a subcommand name).
   */
  soleDirectOperands?: readonly string[];
  run?: (
    context: CommandRunContext<T>
  ) => void | CommandRunResult | Promise<void | CommandRunResult>;
};

export type Command = CommandDefinition<any>;

export function defineArguments<const T extends CommandArguments>(
  commandArguments: T
): T {
  return commandArguments;
}

export function defineCommand<
  const T extends CommandArguments = CommandArguments,
>(definition: CommandDefinition<T>): CommandDefinition<T> {
  return definition;
}

export function commandArgumentValues(
  argument: CommandArgument
): readonly string[] {
  if (argument.values) return argument.values;
  if (argument.type === 'enum' && argument.options) return argument.options;
  return [];
}

export async function resolveCommandValue<T>(value: Resolvable<T>): Promise<T> {
  if (typeof value === 'function') {
    return await (value as () => T | Promise<T>)();
  }
  return await value;
}
