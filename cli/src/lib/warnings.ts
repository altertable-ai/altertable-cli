import { getCliRuntime, type OutputSink } from '@/lib/runtime.ts';
import { span } from '@/ui/document.ts';
import { renderDisplayText } from '@/ui/terminal/styles.ts';

/** Stable snake_case identifiers that scripts can match on. */
export type CliWarningCode =
  | 'deprecated'
  | 'insecure_tls'
  | 'plaintext_secret_storage'
  | 'secret_in_argv';

export type CliWarning = {
  code: CliWarningCode;
  message: string;
};

export type CliWarningJson = CliWarning & { warning: true };

/**
 * Writes a warning on stderr, never stdout: a `[WARN] …` line for people, or a
 * one-line JSON object in JSON mode so stderr stays one JSON value per line.
 */
export function writeCliWarning(
  warning: CliWarning,
  sink: OutputSink = getCliRuntime().output
): void {
  if (sink.json) {
    const json: CliWarningJson = { warning: true, ...warning };
    sink.writeStderr(JSON.stringify(json));
    return;
  }
  sink.writeStderr(
    renderDisplayText([span('[WARN]', 'warning'), span(` ${warning.message}`)])
  );
}
