import { renderManagementOutput } from '@/lib/management-output.ts';
import { writePagedOutput } from '@/lib/pager.ts';
import type { RenderedQueryFormat } from '@/lib/query-output.ts';
import type { OutputSink } from '@/lib/runtime.ts';
import { span } from '@/ui/document.ts';
import { renderDisplayText } from '@/ui/terminal/styles.ts';

/** What a command reports: data for `--json`, and text for people. */
export type CommandOutput =
  | {
      kind: 'normalized';
      data: unknown;
      humanText: string;
      metadataLines?: readonly string[];
      pageHumanText?: boolean;
    }
  /** A confirmation. People see it on stderr, so stdout stays empty. */
  | { kind: 'ack'; data: Record<string, unknown>; metadataMessage: string }
  /** An API response: the exact body for `--json`, a table for people. */
  | { kind: 'tabular'; body: string; format?: RenderedQueryFormat };

export async function writeCommandOutput(
  output: CommandOutput,
  sink: OutputSink
): Promise<void> {
  if (sink.json) {
    if (output.kind === 'tabular') {
      sink.writeRaw(output.body);
    } else {
      sink.writeJson(output.data);
    }
    return;
  }

  switch (output.kind) {
    case 'normalized':
      if (output.pageHumanText) {
        await writePagedOutput(output.humanText, sink);
      } else {
        sink.writeHuman(output.humanText);
      }
      if (output.metadataLines?.length) {
        sink.writeMetadata([...output.metadataLines]);
      }
      return;
    case 'ack':
      sink.writeMetadata([
        renderDisplayText([span(output.metadataMessage, 'subtle')]),
      ]);
      return;
    case 'tabular': {
      const text = renderManagementOutput(output.body, output.format);
      if (output.format === undefined) {
        await writePagedOutput(text, sink);
      } else {
        sink.writeHuman(text);
      }
    }
  }
}
