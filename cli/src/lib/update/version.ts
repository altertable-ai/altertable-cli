const VERSION_PATTERN =
  /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export function normalizeVersion(version: string): string {
  return version.trim().replace(/^v/i, '');
}

export function isValidVersion(version: string): boolean {
  return VERSION_PATTERN.test(normalizeVersion(version));
}

/** Orders two semantic versions: negative, zero, or positive. */
export function compareVersions(left: string, right: string): number {
  return Bun.semver.order(normalizeVersion(left), normalizeVersion(right));
}
