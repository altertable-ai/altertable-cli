import { existsSync } from 'node:fs';

import {
  getBootstrapCliContextState,
  isJsonOutput,
  type CliContext,
} from '@/lib/cli-context.ts';
import { createCliSession, type CliSession } from '@/lib/cli-session.ts';
import { configFile } from '@/lib/config.ts';
import { profilesDir } from '@/lib/profile-store.ts';
import { applyTerminalColorFromContext } from '@/ui/terminal/styles.ts';

export type OutputSink = {
  json: boolean;
  debug: boolean;
  writeStderr(line: string): void;
  writeJson(data: unknown): void;
  writeRaw(body: string): void;
  /** Write opaque bytes to stdout with no trailing newline or text decoding. */
  writeBytes(body: Uint8Array): void | Promise<void>;
  writeHuman(text: string): void;
  /**
   * Human status lines on stderr. Dropped in JSON mode, where stderr carries
   * only JSON warnings and errors.
   */
  writeMetadata(lines: string[]): void;
};

export type CliRuntime = {
  context: CliContext;
  output: OutputSink;
  session?: CliSession;
};

let cliRuntime: CliRuntime | undefined;

export function isCliRuntimeReady(): boolean {
  return cliRuntime !== undefined;
}

function createDefaultOutputSink(context: CliContext): OutputSink {
  const sink: OutputSink = {
    json: isJsonOutput(context),
    debug: context.debug,
    writeStderr(line: string): void {
      console.error(line);
    },
    writeJson(data: unknown): void {
      console.log(JSON.stringify(data, null, 2));
    },
    writeRaw(body: string): void {
      console.log(body);
    },
    async writeBytes(body: Uint8Array): Promise<void> {
      // Avoid console.log: it UTF-8-decodes and appends a newline, which breaks parquet.
      await Bun.write(Bun.stdout, body);
    },
    writeHuman(text: string): void {
      console.log(text);
    },
    writeMetadata(lines: string[]): void {
      if (sink.json) return;
      for (const line of lines) {
        console.error(line);
      }
    },
  };
  return sink;
}

export function createCliRuntime(context: CliContext): CliRuntime {
  return {
    context,
    output: createDefaultOutputSink(context),
  };
}

export function getCliRuntime(): CliRuntime {
  if (!cliRuntime) {
    cliRuntime = createCliRuntime(getBootstrapCliContextState());
  }
  return cliRuntime;
}

export function setCliRuntime(runtime: CliRuntime): void {
  cliRuntime = runtime;
}

export function refreshCliRuntimeContext(context: CliContext): void {
  applyTerminalColorFromContext(context);
  const runtime = getCliRuntime();
  runtime.context = context;
  runtime.output.json = isJsonOutput(context);
  runtime.output.debug = context.debug;
  if (existsSync(configFile()) || existsSync(profilesDir())) {
    runtime.session = createCliSession(context);
    return;
  }
  runtime.session = undefined;
}

export function getOutputSink(): OutputSink {
  return getCliRuntime().output;
}
