import { CliError, errorMessage } from '@/lib/errors.ts';
import type { OutputSink } from '@/lib/runtime.ts';

/** Copies a result the server already encoded, byte for byte. */
export async function writeQueryStream(
  stream: ReadableStream<Uint8Array>,
  { outputPath, sink }: { outputPath?: string; sink: OutputSink }
): Promise<void> {
  try {
    if (outputPath === undefined) {
      await forEachChunk(stream, chunk => sink.writeBytes(chunk));
    } else {
      await writeStreamToFile(stream, outputPath);
    }
  } catch (error) {
    // The reader is released before canceling; keep the output or transport error.
    await stream.cancel(error).catch(() => undefined);
    throw error;
  }
}

/** Writes a rendered result. */
export async function writeOutputFile(
  outputPath: string,
  text: string
): Promise<void> {
  await reportingWriteErrors(outputPath, () => Bun.write(outputPath, text));
}

async function writeStreamToFile(
  stream: ReadableStream<Uint8Array>,
  outputPath: string
): Promise<void> {
  const writer = await reportingWriteErrors(outputPath, async () =>
    Bun.file(outputPath).writer()
  );
  try {
    await forEachChunk(stream, chunk =>
      reportingWriteErrors(outputPath, async () => {
        await writer.write(chunk);
      })
    );
  } catch (error) {
    try {
      await writer.end();
    } catch {
      // Finalization must not replace the transport or write failure.
    }
    throw error;
  }
  await reportingWriteErrors(outputPath, async () => writer.end());
}

async function reportingWriteErrors<T>(
  outputPath: string,
  write: () => Promise<T>
): Promise<T> {
  try {
    return await write();
  } catch (cause) {
    throw new CliError(`Could not write output: ${outputPath}`, {
      cause,
      details: errorMessage(cause),
    });
  }
}

async function forEachChunk(
  stream: ReadableStream<Uint8Array>,
  write: (chunk: Uint8Array) => void | Promise<void>
): Promise<void> {
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      await write(value);
    }
  } finally {
    reader.releaseLock();
  }
}
