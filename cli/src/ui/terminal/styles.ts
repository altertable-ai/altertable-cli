import { readEnv, setEnv, unsetEnv } from '@/lib/env.ts';
import type {
  DisplaySpan,
  DisplayText,
  DisplayTextStyle,
} from '@/ui/document.ts';

const DEFAULT_TERMINAL_WIDTH = 80;
const TERMINAL_ELLIPSIS = '…';
const ANSI_ESCAPE_CHARACTER = String.fromCharCode(27);
const ANSI_RESET = '\u001b[0m';
const OSC_HYPERLINK_START = '\u001b]8;;';
const OSC_HYPERLINK_SEPARATOR = '\u0007';
const OSC_HYPERLINK_END = `${OSC_HYPERLINK_START}${OSC_HYPERLINK_SEPARATOR}`;
/** The two sequences this module writes: a style change and a hyperlink. */
const TERMINAL_CONTROL_PATTERN = new RegExp(
  `(${ANSI_ESCAPE_CHARACTER}(?:\\[[0-9;]*m|\\]8;;[^\\u0007]*\\u0007))`,
  'g'
);

type TerminalStyle =
  | Exclude<DisplayTextStyle, 'heading' | 'httpMethod'>
  | 'underline';

const STYLE_CODES: Record<TerminalStyle, [open: number, close: number]> = {
  strong: [1, 22],
  underline: [4, 24],
  accent: [96, 39],
  string: [34, 39],
  boolean: [35, 39],
  number: [33, 39],
  muted: [2, 22],
  subtle: [90, 39],
  success: [32, 39],
  warning: [93, 39],
  error: [31, 39],
};

export type TerminalColorMode = 'auto' | 'always' | 'never';

let contextColorMode: TerminalColorMode | undefined;
let noColorEnvSetByCli = false;
const graphemeSegmenter = new Intl.Segmenter(undefined, {
  granularity: 'grapheme',
});

export function setTerminalColorMode(
  mode: TerminalColorMode | undefined
): void {
  contextColorMode = mode;
}

export function applyTerminalColorFromContext(context: {
  noColor?: boolean;
}): void {
  if (context.noColor) {
    setTerminalColorMode('never');
    setEnv('NO_COLOR', '1');
    noColorEnvSetByCli = true;
    return;
  }
  setTerminalColorMode(undefined);
  if (noColorEnvSetByCli) {
    unsetEnv('NO_COLOR');
    noColorEnvSetByCli = false;
  }
}

export function ensurePromptColorAlignment(): void {
  if (!shouldUseTerminalColor()) {
    setEnv('NO_COLOR', '1');
  }
}

function readEnvColorMode(): TerminalColorMode | undefined {
  try {
    return readEnv('ALTERTABLE_COLOR');
  } catch {
    // Error rendering must remain available while startup validation reports
    // an invalid ALTERTABLE_COLOR value.
    return undefined;
  }
}

function resolveTerminalColorMode(): TerminalColorMode {
  if (contextColorMode !== undefined) {
    return contextColorMode;
  }
  const envMode = readEnvColorMode();
  if (envMode !== undefined) {
    return envMode;
  }
  const noColor = readEnv('NO_COLOR');
  const forceColor = readEnv('FORCE_COLOR');
  if (noColor === '1' || forceColor === '0') {
    return 'never';
  }
  if (forceColor === '1' || forceColor === '2' || forceColor === '3') {
    return 'always';
  }
  return 'auto';
}

function isInteractiveTerminal(): boolean {
  return process.stdout?.isTTY === true || process.stderr?.isTTY === true;
}

export function shouldUseTerminalColor(): boolean {
  const mode = resolveTerminalColorMode();
  if (mode === 'never') {
    return false;
  }
  if (mode === 'always') {
    return true;
  }
  if (
    readEnv('TERM') === 'dumb' ||
    Boolean(readEnv('TEST')) ||
    Boolean(readEnv('CI'))
  ) {
    return false;
  }
  return isInteractiveTerminal();
}

function shouldUseTerminalHyperlinks(): boolean {
  if (!shouldUseTerminalColor()) {
    return false;
  }
  const override = readEnv('OSC_HYPERLINK');
  if (override === '0' || override === 'false') {
    return false;
  }
  if (override === '1' || override === 'true') {
    return true;
  }
  const termProgram = readEnv('TERM_PROGRAM');
  if (readEnv('SSH_CONNECTION') && termProgram !== 'Apple_Terminal') {
    return false;
  }
  if (
    termProgram === 'iTerm.app' ||
    termProgram === 'Apple_Terminal' ||
    termProgram === 'ghostty' ||
    termProgram === 'WezTerm' ||
    termProgram === 'vscode'
  ) {
    return true;
  }
  if (readEnv('WT_SESSION') || readEnv('GHOSTTY_RESOURCES_DIR')) {
    return true;
  }
  return isInteractiveTerminal();
}

function getCodePointDisplayWidth(codePoint: number): number {
  if (
    codePoint === 0x200d ||
    codePoint === 0xfe0e ||
    codePoint === 0xfe0f ||
    (codePoint >= 0x0300 && codePoint <= 0x036f) ||
    (codePoint >= 0x1ab0 && codePoint <= 0x1aff) ||
    (codePoint >= 0x1dc0 && codePoint <= 0x1dff) ||
    (codePoint >= 0x20d0 && codePoint <= 0x20ff) ||
    (codePoint >= 0xfe20 && codePoint <= 0xfe2f) ||
    (codePoint >= 0x1f3fb && codePoint <= 0x1f3ff)
  ) {
    return 0;
  }
  if (
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    (codePoint >= 0x2e80 && codePoint <= 0xa4cf) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xfe10 && codePoint <= 0xfe19) ||
    (codePoint >= 0xfe30 && codePoint <= 0xfe6f) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
    (codePoint >= 0x1f300 && codePoint <= 0x1faff) ||
    (codePoint >= 0x20000 && codePoint <= 0x3ffff)
  ) {
    return 2;
  }
  return 1;
}

function getGraphemeDisplayWidth(grapheme: string): number {
  let width = grapheme.includes('\ufe0f') ? 2 : 0;
  let regionalIndicatorCount = 0;
  for (const character of grapheme) {
    const codePoint = character.codePointAt(0);
    if (codePoint !== undefined) {
      width = Math.max(width, getCodePointDisplayWidth(codePoint));
      if (codePoint >= 0x1f1e6 && codePoint <= 0x1f1ff) {
        regionalIndicatorCount += 1;
      }
    }
  }
  if (regionalIndicatorCount === 2) {
    return 2;
  }
  return width;
}

/**
 * ASCII, Latin letters, general punctuation such as `…`, and box drawing: each
 * code unit is one grapheme, one cell wide, so no segmentation is needed.
 */
const SINGLE_CELL_TEXT =
  /^[\x20-\x7e\u00a0-\u02ff\u2010-\u2027\u2500-\u257f]*$/;

function getPlainTextDisplayWidth(text: string): number {
  if (SINGLE_CELL_TEXT.test(text)) return text.length;
  let width = 0;
  for (const { segment } of graphemeSegmenter.segment(text)) {
    width += getGraphemeDisplayWidth(segment);
  }
  return width;
}

export function getTerminalWidth(): number {
  return globalThis.process?.stdout?.columns ?? DEFAULT_TERMINAL_WIDTH;
}

export function getVisibleTextWidth(text: string): number {
  return getPlainTextDisplayWidth(
    text.includes(ANSI_ESCAPE_CHARACTER)
      ? text.replace(TERMINAL_CONTROL_PATTERN, '')
      : text
  );
}

export type TerminalTextAlignment = 'left' | 'right' | 'center';

export function padVisibleText(
  text: string,
  width: number,
  alignment: TerminalTextAlignment = 'left'
): string {
  const paddingWidth = Math.max(0, width - getVisibleTextWidth(text));
  if (paddingWidth === 0) {
    return text;
  }
  if (alignment === 'right') {
    return `${' '.repeat(paddingWidth)}${text}`;
  }
  if (alignment === 'center') {
    const leftPadding = Math.floor(paddingWidth / 2);
    const rightPadding = paddingWidth - leftPadding;
    return `${' '.repeat(leftPadding)}${text}${' '.repeat(rightPadding)}`;
  }
  return `${text}${' '.repeat(paddingWidth)}`;
}

export function truncateTerminalText(text: string, maxWidth: number): string {
  if (getVisibleTextWidth(text) <= maxWidth) return text;
  if (maxWidth <= 1) return TERMINAL_ELLIPSIS;

  let availableWidth = maxWidth - TERMINAL_ELLIPSIS.length;
  let result = '';
  let isStyled = false;
  let isLinked = false;
  // Splitting on the capturing pattern puts control sequences at odd indexes.
  for (const [index, part] of text.split(TERMINAL_CONTROL_PATTERN).entries()) {
    if (index % 2 === 1) {
      result += part;
      if (part.startsWith(OSC_HYPERLINK_START)) {
        isLinked = part !== OSC_HYPERLINK_END;
      } else {
        isStyled = true;
      }
      continue;
    }
    const fitting = takeStart(part, availableWidth);
    result += fitting;
    if (fitting !== part) break;
    availableWidth -= getPlainTextDisplayWidth(part);
  }
  return [
    result,
    TERMINAL_ELLIPSIS,
    isStyled ? ANSI_RESET : '',
    isLinked ? OSC_HYPERLINK_END : '',
  ].join('');
}

/** Shortens unstyled text, keeping as much of both ends as fits. */
export function truncateTerminalTextMiddle(
  text: string,
  maxWidth: number
): string {
  if (getVisibleTextWidth(text) <= maxWidth) return text;
  const available = Math.max(0, maxWidth - TERMINAL_ELLIPSIS.length);
  const start = takeStart(text, Math.ceil(available / 2));
  const end = takeEnd(text, Math.floor(available / 2));
  return `${start}${TERMINAL_ELLIPSIS}${end}`;
}

function takeStart(text: string, maxWidth: number): string {
  if (SINGLE_CELL_TEXT.test(text)) return text.slice(0, maxWidth);
  let width = 0;
  for (const { segment, index } of graphemeSegmenter.segment(text)) {
    width += getGraphemeDisplayWidth(segment);
    if (width > maxWidth) return text.slice(0, index);
  }
  return text;
}

function takeEnd(text: string, maxWidth: number): string {
  let width = 0;
  for (const { segment, index } of [
    ...graphemeSegmenter.segment(text),
  ].toReversed()) {
    width += getGraphemeDisplayWidth(segment);
    if (width > maxWidth) return text.slice(index + segment.length);
  }
  return text;
}

function applyTerminalStyle(style: TerminalStyle, text: string): string {
  if (!shouldUseTerminalColor()) {
    return text;
  }
  const [open, close] = STYLE_CODES[style];
  return `\u001b[${open}m${text}\u001b[${close}m`;
}

const UNSAFE_TERMINAL_TEXT =
  // oxlint-disable-next-line no-control-regex
  /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/;

function sanitizeTerminalText(text: string): string {
  if (!UNSAFE_TERMINAL_TEXT.test(text)) return text;
  let safe = '';
  for (const character of text) {
    const codePoint = character.codePointAt(0) ?? 0;
    const unsafe =
      codePoint <= 0x1f ||
      (codePoint >= 0x7f && codePoint <= 0x9f) ||
      (codePoint >= 0x202a && codePoint <= 0x202e) ||
      (codePoint >= 0x2066 && codePoint <= 0x2069);
    if (!unsafe) {
      safe += character;
    } else if (codePoint <= 0xff) {
      safe += `\\x${codePoint.toString(16).padStart(2, '0')}`;
    } else {
      safe += `\\u${codePoint.toString(16).padStart(4, '0')}`;
    }
  }
  return safe;
}

const HTTP_METHOD_STYLES: Partial<Record<string, TerminalStyle>> = {
  GET: 'success',
  POST: 'accent',
  PATCH: 'warning',
  PUT: 'string',
  DELETE: 'error',
};

function applyDisplayStyle(
  style: DisplayTextStyle | undefined,
  text: string
): string {
  if (style === undefined) return text;
  if (style === 'heading') {
    const underlined = applyTerminalStyle('underline', text.toUpperCase());
    return applyTerminalStyle('strong', underlined);
  }
  if (style === 'httpMethod') {
    const method = text.toUpperCase();
    return applyTerminalStyle(HTTP_METHOD_STYLES[method] ?? 'subtle', method);
  }
  return applyTerminalStyle(style, text);
}

export function renderDisplayText(text: DisplayText): string {
  if (typeof text === 'string') return sanitizeTerminalText(text);
  return text.map(renderSpan).join('');
}

function renderSpan({ text, style, href }: DisplaySpan): string {
  const safeText = sanitizeTerminalText(text);
  const styled = applyDisplayStyle(style, safeText);
  if (!href) return styled;
  if (isSafeHyperlink(href) && shouldUseTerminalHyperlinks()) {
    return `${OSC_HYPERLINK_START}${href}${OSC_HYPERLINK_SEPARATOR}${styled}${OSC_HYPERLINK_END}`;
  }
  const visibleHref = sanitizeTerminalText(href);
  return safeText === visibleHref
    ? styled
    : `${styled} ${applyTerminalStyle('subtle', `(${visibleHref})`)}`;
}

function isSafeHyperlink(href: string): boolean {
  if (sanitizeTerminalText(href) !== href) return false;
  const protocol = URL.canParse(href) ? new URL(href).protocol : '';
  return protocol === 'http:' || protocol === 'https:';
}
