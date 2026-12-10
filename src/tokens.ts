/**
 * Tokens are the stand-ins a model sees instead of real values: [[PERSON_1]], [[EMAIL_3]].
 * Same (type, value) always gives the same token, so a model can still reason about who is who.
 */

/** Stored and sent form: [[PERSON_7]]. */
export type Token = `[[${string}_${number}]]`;

/** An entity type: upper-case words joined by underscores, each starting with a letter (PERSON, CREDIT_CARD). */
export const TYPE_RE = /^[A-Z][A-Z0-9]*(?:_[A-Z][A-Z0-9]*)*$/;

const TOKEN_BODY = "\\[\\[([A-Z][A-Z0-9]*(?:_[A-Z][A-Z0-9]*)*)_(\\d+)\\]\\]";

/** Global regex for tokens in text. Reset lastIndex, or use findTokens(). */
export const TOKEN_RE = new RegExp(TOKEN_BODY, "g");
const EXACT_TOKEN_RE = new RegExp(`^${TOKEN_BODY}$`);

export function isValidType(type: string): boolean {
  return TYPE_RE.test(type);
}

/** ("PERSON", 7) -> "[[PERSON_7]]" */
export function formatToken(type: string, n: number): Token {
  if (!isValidType(type)) {
    throw new TypeError(
      `Invalid entity type "${type}": use upper-case words joined by underscores, like PERSON or CREDIT_CARD`,
    );
  }
  if (!Number.isSafeInteger(n) || n < 1) {
    throw new RangeError(`Token number must be a positive integer, got ${n}`);
  }
  return `[[${type}_${n}]]`;
}

export function parseToken(s: string): { type: string; n: number } | null {
  const match = EXACT_TOKEN_RE.exec(s);
  if (!match) return null;
  const [, type, digits] = match;
  if (!type || !digits) return null;
  const n = Number(digits);
  if (!Number.isSafeInteger(n) || n < 1) return null;
  return { type, n };
}

export function isToken(s: string): s is Token {
  return parseToken(s) !== null;
}

/** Tokens in `text`, unique, in order of first appearance. */
export function findTokens(text: string): Token[] {
  const seen = new Set<Token>();
  for (const match of text.matchAll(TOKEN_RE)) {
    if (isToken(match[0])) seen.add(match[0]);
  }
  return [...seen];
}

/** [start, end) spans of every token in `text`. */
export function tokenSpans(text: string): [number, number][] {
  const spans: [number, number][] = [];
  for (const match of text.matchAll(TOKEN_RE)) {
    spans.push([match.index, match.index + match[0].length]);
  }
  return spans;
}
