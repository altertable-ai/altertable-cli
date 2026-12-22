/**
 * Runs one operation per key at a time; callers that arrive meanwhile share its
 * result.
 */
export function singleFlight<Input, Result>(
  run: (input: Input) => Promise<Result>,
  keyOf: (input: Input) => string
): (input: Input) => Promise<Result> {
  const pending = new Map<string, Promise<Result>>();
  return input => {
    const key = keyOf(input);
    const current = pending.get(key);
    if (current) return current;
    const started = run(input).finally(() => pending.delete(key));
    pending.set(key, started);
    return started;
  };
}
