import {
  resolveProfileReference,
  resolveWorkingProfile,
} from '@/lib/profile-store.ts';
import type { CliContext, CliRuntime, OutputSink } from '@/lib/runtime.ts';

export type ExecutionContext = {
  cli: CliContext;
  output: OutputSink;
  profile: string;
};

export function createExecutionContext(runtime: CliRuntime): ExecutionContext {
  return {
    cli: runtime.context,
    output: runtime.output,
    profile: resolveWorkingProfile(runtime.context.profile),
  };
}

export function createDiagnosticExecutionContext(
  runtime: CliRuntime
): ExecutionContext {
  return {
    cli: runtime.context,
    output: runtime.output,
    profile: resolveProfileReference(runtime.context.profile),
  };
}
