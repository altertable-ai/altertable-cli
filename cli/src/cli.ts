#!/usr/bin/env bun
import { existsSync } from 'node:fs';

import { buildTopLevelCommands } from '@/commands/index.ts';
import {
  executeCommand,
  resolveCommandSelection,
} from '@/lib/command-parser.ts';
import { defineArguments, defineCommand, type Command } from '@/lib/command.ts';
import { configFile } from '@/lib/config-files.ts';
import { validateEnvironment } from '@/lib/env.ts';
import {
  CliError,
  CommandParseError,
  EXIT_SUCCESS,
  getCliExitCode,
  isErrnoError,
  shouldShowCommandExamplesOnError,
} from '@/lib/errors.ts';
import {
  mergeGlobalFlagsFromArgs,
  parseGlobalOutputFlags,
} from '@/lib/global-flags.ts';
import { profilesDir, resolveProfileReference } from '@/lib/profile-store.ts';
import { getCliContext, isJsonOutput, setCliContext } from '@/lib/runtime.ts';
import { maybeShowUpdateNotice } from '@/lib/update/check.ts';
import { showAltertableUsage, showCommandExamples } from '@/lib/usage.ts';
import {
  renderCliError,
  renderCliErrorDetails,
  renderCliErrorJson,
} from '@/ui/error.ts';
import { VERSION } from '@/version.ts';

const ROOT_ARGS = defineArguments({
  help: {
    type: 'boolean',
    alias: 'h',
    description: 'Show this help',
    flagScope: 'global',
  },
  version: {
    type: 'boolean',
    alias: 'v',
    description: 'Show the Altertable CLI version',
    flagScope: 'root-only',
  },
  debug: {
    type: 'boolean',
    alias: 'd',
    description: 'Enable debug output',
    flagScope: 'global',
  },
  json: {
    type: 'boolean',
    description: 'Machine-readable JSON output',
    flagScope: 'global',
  },
  agent: {
    type: 'boolean',
    description:
      'Agent-friendly preset: structured JSON output, no pager or terminal styling',
    flagScope: 'global',
  },
  'no-agent': {
    type: 'boolean',
    description: 'Disable agent mode, including automatic detection',
    flagScope: 'global',
  },
  'no-color': {
    type: 'boolean',
    description: 'Disable terminal colors and styling',
    flagScope: 'global',
  },
  profile: {
    type: 'string',
    description: 'Use a named profile for this command only',
    flagScope: 'global',
  },
  'connect-timeout': {
    type: 'string',
    description: 'HTTP connect timeout in seconds (default 30)',
    flagScope: 'global',
  },
  'read-timeout': {
    type: 'string',
    description:
      'HTTP read timeout in seconds (default 60; 0 = no limit for streams)',
    flagScope: 'global',
  },
  'ignore-ssl-errors': {
    type: 'boolean',
    description:
      'Skip TLS certificate verification for HTTPS requests (for development only, e.g. self-signed local servers)',
    flagScope: 'global',
  },
});

export function buildMainCommand(): Command {
  let mainCommand: Command;

  const topLevelCommands = buildTopLevelCommands(() => mainCommand);

  mainCommand = defineCommand({
    metadata: {
      name: 'altertable',
      description: `Altertable CLI v${VERSION} • Query and manage your data platform from the terminal.`,
      examples: [
        'altertable profile configure',
        'altertable profile show',
        'altertable api route',
        'altertable api /environments/production/databases',
        'altertable query "SELECT * FROM analytics.main.events ORDER BY timestamp DESC LIMIT 10"',
      ],
    },
    args: ROOT_ARGS,
    subcommands: topLevelCommands,
    run({ args }) {
      const context = mergeGlobalFlagsFromArgs(getCliContext(), args);
      setCliContext(context);
      // Reject a wrong profile selection even for commands that need no profile.
      if (existsSync(configFile()) || existsSync(profilesDir())) {
        resolveProfileReference(context.profile);
      }
    },
  });

  return mainCommand;
}

const main = buildMainCommand();

function handleCliError(error: unknown): number {
  const context = getCliContext();
  if (isJsonOutput(context)) {
    console.error(renderCliErrorJson(error));
  } else {
    console.error(renderCliError(error));

    if (error instanceof CliError && error.details) {
      console.error(renderCliErrorDetails(error.details));
    }
  }

  if (context.debug && error instanceof Error && error.stack) {
    console.error(error.stack);
  }

  return getCliExitCode(error);
}

async function bootstrap(): Promise<number> {
  const rawArgs = process.argv.slice(2);

  try {
    // Activate only non-throwing output flags before parsing the full invocation.
    // This preserves JSON errors while keeping profiles and timeouts inside the
    // command parser's error boundary.
    setCliContext(parseGlobalOutputFlags(rawArgs));

    if (requestsHelp(rawArgs)) {
      const selection = resolveCommandSelection(main, rawArgs);
      showAltertableUsage(selection, main);
      await maybeShowUpdateNotice({
        context: getCliContext(),
        commandName: selection.commandPath.at(0) ?? 'help',
      });
      return EXIT_SUCCESS;
    }

    if (requestsVersion(rawArgs)) {
      console.log(VERSION);
      return EXIT_SUCCESS;
    }

    validateEnvironment();
    const selection = await executeCommand(main, rawArgs);
    if (!selection.command.run) showAltertableUsage(selection, main);
    await maybeShowUpdateNotice({
      context: getCliContext(),
      commandName: selection.commandPath.at(0),
    });
    return selection.exitCode;
  } catch (error) {
    // The reader of a pipe, such as `head`, has all the output it wants.
    if (isErrnoError(error, 'EPIPE')) return EXIT_SUCCESS;
    if (!isJsonOutput(getCliContext())) {
      const selection = resolveCommandSelection(main, rawArgs);
      if (error instanceof CommandParseError) {
        showAltertableUsage(selection, main);
      } else if (shouldShowCommandExamplesOnError(error)) {
        showCommandExamples(selection.command);
      }
    }
    return handleCliError(error);
  }
}

function requestsHelp(rawArgs: readonly string[]): boolean {
  const separatorIndex = rawArgs.indexOf('--');
  const options =
    separatorIndex === -1 ? rawArgs : rawArgs.slice(0, separatorIndex);
  return (
    rawArgs.length === 0 ||
    options.some(token => token === '--help' || token === '-h')
  );
}

function requestsVersion(rawArgs: readonly string[]): boolean {
  return (
    rawArgs.length === 1 && (rawArgs[0] === '--version' || rawArgs[0] === '-v')
  );
}

if (import.meta.main) {
  void bootstrap().then(exitCode => {
    process.exitCode = exitCode;
  });
}
