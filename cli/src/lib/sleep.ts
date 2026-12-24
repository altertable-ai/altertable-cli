/** Timers store the delay in 32 bits; a longer one fires immediately instead. */
export const MAX_TIMER_MS = 2 ** 31 - 1;

export function sleep(milliseconds: number): Promise<void> {
  return new Promise(resolve => {
    setTimeout(resolve, milliseconds);
  });
}
