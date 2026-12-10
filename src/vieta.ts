import { MemoryStore } from "./store/memory.js";
import { foldWithMap, findSpans, normalizeValue, wholeWordRegExp } from "./text.js";
import { findTokens, isToken, parseToken, TOKEN_RE, tokenSpans, type Token } from "./tokens.js";
import type { Detector, Entity, VaultStore } from "./types.js";

export interface VietaOptions {
  /** Where token <-> value pairs live. Default: in memory. */
  store?: VaultStore;
  /** Run in parallel on every anonymize() call; results are merged. */
  detectors?: Detector[];
  /** Values that are never tokenised (your own company name, product names, "Santa"). */
  allowlist?: string[];
  /**
   * Other spellings of one value, per type: { LOCATION: { "NYC": "New York", "Brně": "Brno" } }.
   * Aliases share the canonical value's token and are caught by the leak check.
   */
  aliases?: Record<string, Record<string, string>>;
  /**
   * Also replace values already in the vault, even when no detector flags them this time.
   * Once "Peter Theil" is known, a later "Peter" is caught too. Default true.
   */
  matchKnownValues?: boolean;
  /** Types whose single words (3+ letters) are matched on their own. Default ["PERSON"]. */
  nameTypes?: string[];
}

export interface AnonymizeResult {
  /** The text with every detected value replaced by its token. */
  text: string;
  /** Tokens in order of first appearance, no duplicates. */
  tokens: Token[];
  /** Distinct tokens per type. */
  counts: Record<string, number>;
}

export interface CheckResult {
  /** True when no known real value appears in the text. */
  clean: boolean;
  /** Tokens whose real values appear in the text. Names the token, never the value. */
  leaks: Token[];
}

export interface DeanonymizeOptions {
  /** "json" escapes values for use inside a JSON string (tool-call arguments). */
  escape?: "json";
}

export class RealValueError extends Error {
  readonly tokens: Token[];
  constructor(tokens: Token[]) {
    // Names the token, never the value: an agent can fix this without seeing who it is.
    super(`text contains real values (${tokens.join(", ")})`);
    this.name = "RealValueError";
    this.tokens = tokens;
  }
}

interface Kept {
  text: string;
  type: string;
  order: number;
  key: string;
}

/**
 * The vault: swaps personal data for stable tokens before a model sees it, and swaps it back for
 * whoever is allowed to see it. Plain TypeScript; detection is pluggable.
 */
export class Vieta {
  readonly store: VaultStore;
  readonly detectors: Detector[];
  private allow: Set<string>;
  private aliases: Record<string, Map<string, string>>;
  private matchKnown: boolean;
  private nameTypes: Set<string>;

  constructor(options: VietaOptions = {}) {
    this.store = options.store ?? new MemoryStore();
    this.detectors = options.detectors ?? [];
    this.allow = new Set((options.allowlist ?? []).map(normalizeValue).filter(Boolean));
    this.aliases = {};
    for (const [type, map] of Object.entries(options.aliases ?? {})) {
      this.aliases[type] = new Map(
        Object.entries(map).map(([alias, canonical]) => [normalizeValue(alias), canonical]),
      );
    }
    this.matchKnown = options.matchKnownValues ?? true;
    this.nameTypes = new Set(options.nameTypes ?? ["PERSON"]);
  }

  isAllowed(value: string): boolean {
    return this.allow.has(normalizeValue(value));
  }

  /** The value the vault stores for this type: aliases resolve to their canonical spelling. */
  canonical(value: string, type: string): string {
    const trimmed = value.normalize("NFC").trim();
    return this.aliases[type]?.get(normalizeValue(trimmed)) ?? trimmed;
  }

  /**
   * What matching looks for: the whole value, every alias of it, and for name types each word of
   * 3+ letters of a multi-word value ("Peter" of "Peter Theil").
   */
  needlesFor(type: string, value: string): string[] {
    const whole = normalizeValue(value);
    if (!whole) return [];
    const needles = [whole];
    const add = (n: string) => {
      if (n && !this.allow.has(n) && !needles.includes(n)) needles.push(n);
    };
    const aliases = this.aliases[type];
    if (aliases) {
      for (const [alias, canonical] of aliases) {
        if (normalizeValue(canonical) === whole) add(alias);
      }
    }
    if (this.nameTypes.has(type)) {
      const words = whole.split(" ");
      if (words.length > 1) for (const w of words) if (w.length >= 3) add(w);
    }
    return needles;
  }

  /** Runs every detector and merges the results. */
  async detect(text: string): Promise<Entity[]> {
    const results = await Promise.all(this.detectors.map((d) => d.detect(text)));
    return results.flat();
  }

  /**
   * Replaces personal data with tokens. Pass `entities` to skip the detectors and use your own.
   * Text that already contains tokens is safe to pass again: tokens are left alone.
   */
  async anonymize(text: string, entities?: Entity[]): Promise<AnonymizeResult> {
    const source = text.normalize("NFC");
    const found = entities ?? (await this.detect(source));
    const folded = foldWithMap(source);

    const kept: Kept[] = [];
    for (const e of found) {
      const value = e.text.normalize("NFC").trim();
      const key = normalizeValue(value);
      if (!key || this.allow.has(key) || isToken(value)) continue;
      const order = e.start ?? findSpans(folded, key)[0]?.[0] ?? Number.MAX_SAFE_INTEGER;
      kept.push({ text: value, type: e.type, order, key });
    }
    kept.sort((a, b) => a.order - b.order);

    // A single word that is part of a longer name of the same type in this text takes that name's token.
    const fullNameOf = (e: Kept) =>
      this.nameTypes.has(e.type) && !e.key.includes(" ")
        ? kept.find(
            (f) => f !== e && f.type === e.type && f.key.includes(" ") && f.key.split(" ").includes(e.key),
          )
        : undefined;

    // Tokenise in text order, so numbering follows the text.
    const tokenOf = new Map<Kept, Token>();
    for (const e of kept) {
      if (fullNameOf(e)) continue;
      const value = this.canonical(e.text, e.type);
      const key = normalizeValue(value);
      if (!key || this.allow.has(key)) continue;
      tokenOf.set(e, await this.store.getOrCreate(e.type, key, value));
    }
    for (const e of kept) {
      const full = fullNameOf(e);
      const token = full && tokenOf.get(full);
      if (token) tokenOf.set(e, token);
    }

    // (needle, token) pairs: what was detected, its aliases and name parts, then known vault values.
    const pairs = new Map<string, Token>();
    const add = (needle: string, token: Token) => {
      if (needle && !this.allow.has(needle) && !pairs.has(needle)) pairs.set(needle, token);
    };
    for (const e of kept) {
      const token = tokenOf.get(e);
      if (token) add(e.key, token);
    }
    for (const e of kept) {
      const token = tokenOf.get(e);
      if (token) for (const n of this.needlesFor(e.type, this.canonical(e.text, e.type))) add(n, token);
    }
    if (this.matchKnown) {
      for (const entry of await this.store.entries()) {
        for (const n of this.needlesFor(entry.type, entry.value)) add(n, entry.token);
      }
    }

    // Longest needle first; a match may not overlap an earlier one or a token already in the text.
    const blocked = tokenSpans(source).map(([start, end]) => ({ start, end }));
    const spans: { start: number; end: number; token: Token }[] = [];
    const sorted = [...pairs].sort(([a], [b]) => b.length - a.length);
    for (const [needle, token] of sorted) {
      for (const [start, end] of findSpans(folded, needle)) {
        const overlaps = (s: { start: number; end: number }) => start < s.end && s.start < end;
        if (blocked.some(overlaps) || spans.some(overlaps)) continue;
        spans.push({ start, end, token });
      }
    }

    let out = source;
    for (const s of [...spans].sort((a, b) => b.start - a.start)) {
      out = out.slice(0, s.start) + s.token + out.slice(s.end);
    }

    const tokens: Token[] = [];
    for (const s of [...spans].sort((a, b) => a.start - b.start)) {
      if (!tokens.includes(s.token)) tokens.push(s.token);
    }
    const counts: Record<string, number> = {};
    for (const t of tokens) {
      const parsed = parseToken(t);
      if (parsed) counts[parsed.type] = (counts[parsed.type] ?? 0) + 1;
    }
    return { text: out, tokens, counts };
  }

  /** Real values for these tokens; unknown tokens map to null. Only for the trusted side. */
  async reveal(tokens: Token[]): Promise<Record<Token, string | null>> {
    const unique = [...new Set(tokens)];
    const found = await this.store.lookup(unique);
    const out: Record<Token, string | null> = {};
    for (const t of unique) out[t] = found.get(t) ?? null;
    return out;
  }

  /** Replaces every known token with its real value; unknown tokens stay. Only for the trusted side. */
  async deanonymize(text: string, options: DeanonymizeOptions = {}): Promise<string> {
    const found = await this.store.lookup(findTokens(text));
    return text.replace(TOKEN_RE, (match) => {
      if (!isToken(match)) return match;
      const value = found.get(match);
      if (value === undefined) return match;
      return options.escape === "json" ? JSON.stringify(value).slice(1, -1) : value;
    });
  }

  /** Which known real values (aliases and name parts included) appear in `text`. */
  async check(text: string): Promise<CheckResult> {
    const { folded } = foldWithMap(text.normalize("NFC"));
    const leaks: Token[] = [];
    for (const entry of await this.store.entries()) {
      const hit = this.needlesFor(entry.type, entry.value).some((n) => {
        const re = wholeWordRegExp(n);
        return re.test(folded);
      });
      if (hit) leaks.push(entry.token);
    }
    return { clean: leaks.length === 0, leaks };
  }

  /** Throws RealValueError if `text` contains any known real value. Use it on everything leaving the trust boundary. */
  async assertClean(text: string): Promise<void> {
    const { leaks } = await this.check(text);
    if (leaks.length > 0) throw new RealValueError(leaks);
  }

  async close(): Promise<void> {
    await this.store.close?.();
  }
}
