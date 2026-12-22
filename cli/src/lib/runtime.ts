import { applyTerminalColorFromContext } from '@/ui/terminal/styles.ts';

/** Global flags of the current invocation. */
export type CliContext = {
  debug: boolean;
  json: boolean;
  agent: boolean;
  noColor?: boolean;
  profile?: string;
  connectTimeoutMs?: number;
  readTimeoutMs?: number;
  ignoreSslErrors?: boolean;
};

export type CliRuntime = {
  context: CliContext;
  output: OutputSink;
};

export type OutputSink = {
  readonly json: boolean;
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

let cliRuntime = createCliRuntime({ debug: false, json: false, agent: false });

export function getCliRuntime(): CliRuntime {
  return cliRuntime;
}

/** @internal Tests swap the runtime; commands receive theirs from the parser. */
export function setCliRuntime(runtime: CliRuntime): void {
  cliRuntime = runtime;
}

export function getCliContext(): CliContext {
  return cliRuntime.context;
}

export function setCliContext(context: CliContext): void {
  applyTerminalColorFromContext(context);
  cliRuntime.context = context;
}

export function getOutputSink(): OutputSink {
  return cliRuntime.output;
}

export function isJsonOutput(context: CliContext = getCliContext()): boolean {
  return context.json || context.agent;
}

export function createCliRuntime(context: CliContext): CliRuntime {
  const runtime: CliRuntime = {
    context,
    output: {
      get json() {
        return isJsonOutput(runtime.context);
      },
      writeStderr(line) {
        console.error(line);
      },
      writeJson(data) {
        console.log(JSON.stringify(data, null, 2));
      },
      writeRaw(body) {
        console.log(body);
      },
      async writeBytes(body) {
        // Avoid console.log: it UTF-8-decodes and appends a newline, which breaks parquet.
        await Bun.write(Bun.stdout, body);
      },
      writeHuman(text) {
        console.log(text);
      },
      writeMetadata(lines) {
        if (isJsonOutput(runtime.context)) return;
        for (const line of lines) {
          console.error(line);
        }
      },
    },
  };
  return runtime;
}
