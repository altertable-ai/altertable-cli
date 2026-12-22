// Substring patterns — a key is sensitive if it *contains* any of these (so
// "access_token"/"refresh_token"/"client_secret" are all covered, not just exact "token").
const SENSITIVE_JSON_KEY_PATTERNS = ['password', 'secret', 'token', 'api_key'];
export const MASKED_PASSWORD_PLACEHOLDER = '[MASKED]';

const PASSWORD_FIELD_PATTERN = /(password\s*:)\s*\S+/gi;

/** Replace password values in credential strings (e.g. requested_by) with a fixed placeholder. */
export function redactPasswordFieldInText(text: string): string {
  return text.replace(
    PASSWORD_FIELD_PATTERN,
    `$1 ${MASKED_PASSWORD_PLACEHOLDER}`
  );
}

const BODY_MAX_LENGTH = 512;

function isSensitiveJsonKey(key: string): boolean {
  const lower = key.toLowerCase();
  return SENSITIVE_JSON_KEY_PATTERNS.some(pattern => lower.includes(pattern));
}

export function redactSensitiveJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(redactSensitiveJsonValue);
  }
  if (typeof value === 'object' && value !== null) {
    const redacted: Record<string, unknown> = {};
    for (const [key, entryValue] of Object.entries(value)) {
      redacted[key] = isSensitiveJsonKey(key)
        ? '[REDACTED]'
        : redactSensitiveJsonValue(entryValue);
    }
    return redacted;
  }
  return value;
}

/** Redact sensitive object fields while preserving all non-sensitive JSON source lexemes. */
export function redactSensitiveJsonText(source: string): string {
  JSON.parse(source);
  let output = '';
  let redactNextValue = false;
  let redactedDepth = 0;

  for (const { token, isKey } of jsonTokens(source)) {
    const opens = token === '{' || token === '[';

    if (redactedDepth > 0) {
      if (opens) redactedDepth += 1;
      if (token === '}' || token === ']') redactedDepth -= 1;
      continue;
    }
    if (redactNextValue && token !== ':' && token.trim() !== '') {
      output += '"[REDACTED]"';
      redactNextValue = false;
      if (opens) redactedDepth = 1;
      continue;
    }
    output += token;
    if (isKey) {
      redactNextValue = isSensitiveJsonKey(JSON.parse(token) as string);
    }
  }
  return output;
}

/** Splits valid JSON into its source text, whitespace included. */
export function* jsonTokens(
  source: string
): Generator<{ token: string; isKey: boolean }> {
  let position = 0;
  while (position < source.length) {
    const token = readJsonToken(source, position);
    position += token.length;
    yield {
      token,
      isKey: token.startsWith('"') && isFollowedByColon(source, position),
    };
  }
}

function readJsonToken(source: string, start: number): string {
  if (source[start] !== '"') {
    const pattern = /\s+|[{}[\],:]|[^\s"{}[\],:]+/y;
    pattern.lastIndex = start;
    return pattern.exec(source)?.[0] ?? '';
  }
  // Scanned by hand: a regular expression gives up on very long strings.
  let end = start + 1;
  while (source[end] !== '"') end += source[end] === '\\' ? 2 : 1;
  return source.slice(start, end + 1);
}

/** In valid JSON, a string followed by a colon is always an object key. */
function isFollowedByColon(source: string, position: number): boolean {
  const pattern = /\s*:/y;
  pattern.lastIndex = position;
  return pattern.test(source);
}

export function truncateBodySnippet(body: string): string {
  return body.length <= BODY_MAX_LENGTH
    ? body
    : `${body.slice(0, BODY_MAX_LENGTH)}…`;
}

/** A body safe to log: JSON with sensitive fields redacted, anything else truncated. */
export function redactBody(body: string, indent?: number): string {
  if (/^\s*[{[]/.test(body)) {
    try {
      return JSON.stringify(
        redactSensitiveJsonValue(JSON.parse(body)),
        null,
        indent
      );
    } catch {
      // fall through to truncation
    }
  }
  return truncateBodySnippet(body);
}
