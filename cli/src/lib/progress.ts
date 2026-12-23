import { isJsonOutput } from '@/lib/runtime.ts';
import { span } from '@/ui/document.ts';
import { renderDisplayText } from '@/ui/terminal/styles.ts';

export type ProgressStatus = 'active' | 'success' | 'error';

const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const REDRAW_INTERVAL_MS = 80;

export function shouldShowProgress(): boolean {
  return process.stderr.isTTY && !isJsonOutput();
}

export function formatUploadProgress(
  sentBytes: number,
  totalBytes: number
): string {
  const percent = Math.min(100, Math.round((sentBytes / totalBytes) * 100));
  return renderDisplayText([
    span(`Uploading ${percent}% (${sentBytes}/${totalBytes} bytes)`, 'muted'),
  ]);
}

export function formatProgressStatus(
  status: ProgressStatus,
  message: string
): string {
  if (status === 'success') {
    return renderDisplayText([span('✓', 'success'), span(` ${message}`)]);
  }
  if (status === 'error') {
    return renderDisplayText([span('✗', 'error'), span(` ${message}`)]);
  }
  return renderDisplayText([span(message, 'muted')]);
}

type UploadProgressReporter = {
  report: (sentBytes: number) => void;
  clear: () => void;
};

export function createUploadProgressReporter(
  totalBytes: number
): UploadProgressReporter {
  let lineLength = 0;
  let lastDrawnAt = -Infinity;

  /** Called for every chunk; redraws no more often than a spinner does. */
  function report(sentBytes: number): void {
    const now = performance.now();
    if (sentBytes < totalBytes && now - lastDrawnAt < REDRAW_INTERVAL_MS) {
      return;
    }
    lastDrawnAt = now;
    const line = formatUploadProgress(sentBytes, totalBytes);
    process.stderr.write(`\r${line.padEnd(lineLength)}`);
    lineLength = line.length;
  }

  function clear(): void {
    process.stderr.write(`\r${' '.repeat(lineLength)}\r`);
  }

  report(0);
  return { report, clear };
}

/** Starts a spinner and returns the function that replaces it with a final message. */
export function startProgress(
  message: string
): (finalMessage?: string) => void {
  if (!shouldShowProgress()) return () => {};

  const label = message.endsWith('…') ? message : `${message}…`;
  let frameIndex = 0;

  function writeFrame(): void {
    const frame = SPINNER_FRAMES[frameIndex % SPINNER_FRAMES.length] ?? '⠋';
    frameIndex += 1;
    process.stderr.write(
      `\r${renderDisplayText([span(frame, 'accent')])} ${formatProgressStatus('active', label)}`
    );
  }

  writeFrame();
  const interval = setInterval(writeFrame, REDRAW_INTERVAL_MS);

  return (finalMessage = '') => {
    clearInterval(interval);
    process.stderr.write(`\r${' '.repeat(label.length + 4)}\r`);
    process.stderr.write(`${finalMessage}\n`);
  };
}
