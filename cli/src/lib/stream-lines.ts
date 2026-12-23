export async function* readTextStreamLines(
  stream: ReadableStream<Uint8Array>
): AsyncGenerator<string, void, undefined> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  /** Start of a line whose end has not arrived yet. */
  let pending = '';
  let complete = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        complete = true;
        break;
      }
      // Search only the new text: rescanning `pending` for every chunk would
      // make a long line quadratic.
      const text = decoder.decode(value, { stream: true });
      let lineStart = 0;
      let newlineIndex = text.indexOf('\n');
      while (newlineIndex !== -1) {
        yield withoutCarriageReturn(
          pending + text.slice(lineStart, newlineIndex)
        );
        pending = '';
        lineStart = newlineIndex + 1;
        newlineIndex = text.indexOf('\n', lineStart);
      }
      pending += text.slice(lineStart);
    }

    pending += decoder.decode();
    if (pending.length > 0) yield withoutCarriageReturn(pending);
  } finally {
    if (!complete) {
      // Preserve the original parse/transport failure if cancellation also fails.
      await reader.cancel().catch(() => undefined);
    }
    reader.releaseLock();
  }
}

function withoutCarriageReturn(line: string): string {
  return line.endsWith('\r') ? line.slice(0, -1) : line;
}
