import {
  aliasFlagToken,
  isArgumentRequired,
  stringList,
} from '@/lib/command-descriptor.ts';
import {
  commandArgumentValues,
  declaredArguments,
  type Command,
  type CommandArgument,
  type CommandArguments,
  type CommandRunResult,
} from '@/lib/command.ts';
import { CommandParseError, EXIT_SUCCESS } from '@/lib/errors.ts';
import {
  createExecutionContext,
  type ExecutionContext,
} from '@/lib/execution-context.ts';
import { getCliRuntime } from '@/lib/runtime.ts';
import { type CliWarning, writeCliWarning } from '@/lib/warnings.ts';

export type CommandSelection = {
  command: Command;
  /** Canonical names below the root command, e.g. `['query', 'show']`. */
  commandPath: string[];
};

export type CommandExecutionResult = CommandSelection & CommandRunResult;

export async function executeCommand(
  root: Command,
  rawArgs: readonly string[]
): Promise<CommandExecutionResult> {
  const invocation = selectInvocation(root, rawArgs, 'strict');
  const parsed = parseInvocationArguments(root, invocation, rawArgs);
  for (const warning of [
    ...invocation.deprecationWarnings,
    ...deprecatedOptionWarnings(root, invocation.command, parsed),
  ]) {
    writeCliWarning(warning);
  }
  const { command, commandPath } = invocation;
  let runResult = await root.run?.(createRunContext(root, parsed));
  if (command !== root && command.run) {
    runResult = await command.run(createRunContext(command, parsed));
  }
  return {
    command,
    commandPath,
    exitCode: runResult?.exitCode ?? EXIT_SUCCESS,
  };
}

/** The deepest command the tokens name, ignoring anything malformed. */
export function resolveCommandSelection(
  root: Command,
  tokens: readonly string[]
): CommandSelection {
  const { command, commandPath } = selectInvocation(root, tokens, 'lenient');
  return { command, commandPath };
}

type SelectedInvocation = CommandSelection & {
  commandTokenIndexes: ReadonlySet<number>;
  deprecationWarnings: CliWarning[];
};

function selectInvocation(
  root: Command,
  tokens: readonly string[],
  validation: 'strict' | 'lenient'
): SelectedInvocation {
  let command = root;
  let options = availableOptions(root, command);
  const commandPath: string[] = [];
  const commandTokenIndexes = new Set<number>();
  const deprecationWarnings: CliWarning[] = [];

  function reject(problem: string): void {
    if (validation === 'strict') throw new CommandParseError(problem);
  }

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (token === '--') {
      const operand = tokens[index + 1];
      if (command === root && operand !== undefined)
        reject(`Unknown command ${operand}.`);
      break;
    }

    if (token.startsWith('-')) {
      const option = readOption(tokens, index, options);
      if ('problem' in option) reject(option.problem);
      else index = option.lastIndex;
      continue;
    }

    const subcommand = findSubcommand(command, token);
    if (subcommand) {
      command = subcommand.command;
      options = availableOptions(root, command);
      commandPath.push(subcommand.name);
      commandTokenIndexes.add(index);
      const deprecated = command.metadata?.deprecated;
      if (deprecated !== undefined) {
        deprecationWarnings.push(
          deprecationWarning(`altertable ${commandPath.join(' ')}`, deprecated)
        );
      }
      continue;
    }

    // An operand of the selected command: subcommand names no longer apply.
    if (command !== root) break;
    reject(`Unknown command ${token}.`);
  }

  return { command, commandPath, commandTokenIndexes, deprecationWarnings };
}

function findSubcommand(
  parent: Command,
  token: string
): { name: string; command: Command } | undefined {
  for (const [name, command] of Object.entries(parent.subcommands ?? {})) {
    if (name === token || stringList(command.metadata?.alias).includes(token))
      return { name, command };
  }
  return undefined;
}

type OptionBinding = {
  name: string;
  argument: CommandArgument;
};

/** Root options plus the command's own, by the token that selects them. */
function availableOptions(
  root: Command,
  command: Command
): Map<string, OptionBinding> {
  const bindings = new Map<string, OptionBinding>();
  for (const [name, argument] of Object.entries(
    invocationArguments(root, command)
  )) {
    if (argument.type === 'positional') continue;
    const binding = { name, argument };
    bindings.set(`--${name}`, binding);
    for (const alias of stringList(argument.alias)) {
      bindings.set(aliasFlagToken(alias), binding);
    }
  }
  return bindings;
}

function invocationArguments(
  root: Command,
  command: Command
): CommandArguments {
  return { ...declaredArguments(root), ...declaredArguments(command) };
}

type OptionReading =
  | (OptionBinding & { value: string | true; lastIndex: number })
  | { problem: string };

/** Reads the option at `index`, along with the following token when it is the option's value. */
function readOption(
  tokens: readonly string[],
  index: number,
  options: ReadonlyMap<string, OptionBinding>
): OptionReading {
  const token = tokens[index]!;
  const name = optionName(token);
  const inlineValue = token === name ? undefined : token.slice(name.length + 1);
  const binding = options.get(name);
  if (!binding) return { problem: `Unknown option ${name}.` };
  const { argument } = binding;
  if (argument.flagScope === 'root-only' && tokens.length !== 1)
    return { problem: `${name} is only valid at the command root.` };

  if (argument.type !== 'string' && argument.type !== 'enum') {
    return inlineValue === undefined
      ? { ...binding, value: true, lastIndex: index }
      : { problem: `${name} does not take a value.` };
  }
  if (inlineValue !== undefined)
    return { ...binding, value: inlineValue, lastIndex: index };

  const next = tokens[index + 1];
  if (
    next === undefined ||
    next === '--' ||
    (next.startsWith('-') && options.has(optionName(next)))
  )
    return { problem: `Missing value for ${name}.` };
  return { ...binding, value: next, lastIndex: index + 1 };
}

function optionName(token: string): string {
  const equalsIndex = token.indexOf('=');
  return equalsIndex === -1 ? token : token.slice(0, equalsIndex);
}

function deprecationWarning(subject: string, guidance: string): CliWarning {
  return {
    code: 'deprecated',
    message: `${subject} is deprecated. ${guidance}`,
  };
}

type ParsedArguments = Record<string, string | boolean | string[] | undefined>;

type ParsedInvocation = {
  args: ParsedArguments;
  explicitOptions: ReadonlySet<string>;
};

function parseInvocationArguments(
  root: Command,
  { command, commandTokenIndexes }: SelectedInvocation,
  tokens: readonly string[]
): ParsedInvocation {
  const options = availableOptions(root, command);
  const positionals = Object.entries(declaredArguments(command)).filter(
    ([, argument]) => argument.type === 'positional'
  );
  const args: ParsedArguments = {};
  const explicitOptions = new Set<string>();
  let afterSeparator = false;

  for (let index = 0; index < tokens.length; index += 1) {
    if (commandTokenIndexes.has(index)) continue;
    const token = tokens[index]!;
    if (!afterSeparator && token === '--') {
      afterSeparator = true;
      continue;
    }

    if (!afterSeparator && token.startsWith('-')) {
      const option = readOption(tokens, index, options);
      if ('problem' in option) throw new CommandParseError(option.problem);
      explicitOptions.add(option.name);
      assignParsedValue(args, option.name, option.argument, option.value);
      index = option.lastIndex;
      continue;
    }

    const positional = positionals.shift();
    if (!positional)
      throw new CommandParseError(`Unexpected argument: ${token}.`);
    assignParsedValue(args, ...positional, token);
  }

  applyDefaultsAndValidate(args, invocationArguments(root, command));
  return { args, explicitOptions };
}

function assignParsedValue(
  args: ParsedArguments,
  name: string,
  argument: CommandArgument,
  value: string | true
): void {
  if (argument.type === 'enum') {
    const values = commandArgumentValues(argument);
    if (!values.includes(String(value))) {
      throw new CommandParseError(
        `--${name} must be one of: ${values.join(', ')}.`
      );
    }
  }
  if (argument.repeatable) {
    const previous = args[name];
    args[name] = [...(Array.isArray(previous) ? previous : []), String(value)];
    return;
  }
  args[name] = value;
}

function applyDefaultsAndValidate(
  args: ParsedArguments,
  commandArguments: CommandArguments
): void {
  for (const [name, argument] of Object.entries(commandArguments)) {
    args[name] ??= argument.default as ParsedArguments[string];
    if (args[name] === undefined && isArgumentRequired(argument)) {
      const label = argument.type === 'positional' ? name : `--${name}`;
      throw new CommandParseError(`Missing required argument: ${label}.`);
    }
  }
}

function deprecatedOptionWarnings(
  root: Command,
  command: Command,
  { explicitOptions }: ParsedInvocation
): CliWarning[] {
  const options = invocationArguments(root, command);
  return [...explicitOptions].flatMap(name => {
    const deprecated = options[name]?.deprecated;
    return deprecated === undefined
      ? []
      : [deprecationWarning(`--${name}`, deprecated)];
  });
}

function createRunContext(
  command: Command,
  { args, explicitOptions }: ParsedInvocation
) {
  const runtime = getCliRuntime();
  let execution: ExecutionContext | undefined;
  return {
    command,
    args,
    explicitOptions,
    runtime,
    sink: runtime.output,
    get execution() {
      execution ??= createExecutionContext(runtime);
      return execution;
    },
  };
}
