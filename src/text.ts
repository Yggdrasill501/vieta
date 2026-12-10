/**
 * Matching on values, not offsets: case- and diacritic-insensitive, whole words only.
 * "Tomáš", "TOMAS" and "tomas" are one value; "Peter" does not match inside "Peterson".
 */

/** Matching key: NFD, strip combining marks, lowercase, collapse whitespace, trim. "TOMÁŠ " -> "tomas" */
export function normalizeValue(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * A lowercased copy of `text` without diacritics, with a map from every code unit of the copy
 * back to the original span it came from. Same folding as normalizeValue, minus the whitespace
 * collapse, which the needle regex handles with \s+.
 */
export interface FoldedText {
  folded: string;
  start: number[];
  end: number[];
}

export function foldWithMap(text: string): FoldedText {
  let folded = "";
  const start: number[] = [];
  const end: number[] = [];
  let i = 0;
  for (const ch of text) {
    const piece = ch.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    for (let k = 0; k < piece.length; k++) {
      start.push(i);
      end.push(i + ch.length);
    }
    folded += piece;
    i += ch.length;
  }
  return { folded, start, end };
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Whole-word regex for a normalizeValue()d needle; any run of whitespace matches a space. */
export function wholeWordRegExp(needle: string): RegExp {
  const body = needle.split(" ").map(escapeRegExp).join("\\s+");
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, "gu");
}

/** Every whole-word match of `needle` (already normalised) in the folded text, as [start, end) in the original. */
export function findSpans(text: FoldedText, needle: string): [number, number][] {
  if (!needle) return [];
  const spans: [number, number][] = [];
  for (const m of text.folded.matchAll(wholeWordRegExp(needle))) {
    const s = m.index;
    const e = s + m[0].length - 1;
    const from = text.start[s];
    const to = text.end[e];
    if (from !== undefined && to !== undefined) spans.push([from, to]);
  }
  return spans;
}

/** True if `value` occurs in `text` as whole words, ignoring case and diacritics. */
export function containsValue(text: string, value: string): boolean {
  return findSpans(foldWithMap(text), normalizeValue(value)).length > 0;
}
