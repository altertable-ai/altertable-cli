import { getCliContext } from '@/lib/runtime.ts';

export function logDebug(message: string): void {
  if (getCliContext().debug) {
    console.error(`[DEBUG] ${message}`);
  }
}
