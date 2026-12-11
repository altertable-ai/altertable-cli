/**
 * Treat an empty string flag value as absent, so `--catalog ''` behaves like
 * leaving the flag out.
 */
export function nonEmptyString(value: string | undefined): string | undefined {
  return value === undefined || value === '' ? undefined : value;
}
