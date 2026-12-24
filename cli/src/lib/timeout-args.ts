import { CliError } from '@/lib/errors.ts';
import { MAX_TIMER_MS } from '@/lib/sleep.ts';

export function parseTimeoutSeconds(value: unknown, flagName: string): number {
  const text = String(value).trim();
  const parsedSeconds = Number.parseInt(text, 10);
  if (
    Number.isNaN(parsedSeconds) ||
    parsedSeconds < 0 ||
    String(parsedSeconds) !== text
  ) {
    throw new CliError(
      `Invalid ${flagName}: must be a non-negative integer (seconds).`
    );
  }
  return Math.min(parsedSeconds * 1_000, MAX_TIMER_MS);
}
