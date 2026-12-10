import type { Detector, Entity } from "../types.js";

/** A custom pattern: { type: "EMPLOYEE_ID", pattern: "EMP-\\d{6}" }. */
export interface PatternRule {
  type: string;
  pattern: string | RegExp;
  /** Regex flags when `pattern` is a string. "g" is always added. */
  flags?: string;
  /** Return false to drop a match (checksums, context). */
  validate?: (match: string) => boolean;
}

export interface RegexDetectorOptions {
  /** Built-in rules to use. Default: all of them. */
  builtins?: BuiltinType[];
  /** Your own patterns, tried before the built-ins. */
  patterns?: PatternRule[];
}

export type BuiltinType = "EMAIL" | "IBAN" | "CREDIT_CARD" | "IP_ADDRESS" | "PHONE";

const digits = (s: string) => s.replace(/\D/g, "");

function luhn(s: string): boolean {
  const d = digits(s);
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}

function ibanValid(s: string): boolean {
  const iban = s.replace(/\s+/g, "").toUpperCase();
  if (iban.length < 15 || iban.length > 34) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const v = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch;
    for (const c of v) rem = (rem * 10 + Number(c)) % 97;
  }
  return rem === 1;
}

function phoneLike(s: string): boolean {
  const d = digits(s);
  if (d.length < 9 || d.length > 15) return false;
  if (/^(\d)\1+$/.test(d)) return false;
  return true;
}

/** In priority order: on overlap, the longer match wins, then the earlier rule. */
export const BUILTIN_RULES: Record<BuiltinType, PatternRule> = {
  EMAIL: {
    type: "EMAIL",
    pattern: /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/u,
  },
  IBAN: {
    type: "IBAN",
    pattern: /(?<![\p{L}\p{N}])[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?(?![\p{L}\p{N}])/u,
    validate: ibanValid,
  },
  CREDIT_CARD: {
    type: "CREDIT_CARD",
    pattern: /(?<![\p{N}])\d(?:[ -]?\d){12,18}(?![\p{N}])/u,
    validate: luhn,
  },
  IP_ADDRESS: {
    type: "IP_ADDRESS",
    pattern: /(?<![\p{N}.])(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?![\p{N}]|\.\d)/u,
  },
  PHONE: {
    type: "PHONE",
    pattern:
      /(?<![\p{L}\p{N}+])(?:\+\d{1,3}[ .-]?)?(?:\(\d{1,4}\)[ .-]?)?\d{2,4}(?:[ .-]?\d{2,4}){2,4}(?![\p{L}\p{N}])/u,
    validate: phoneLike,
  },
};

const RANK: string[] = Object.keys(BUILTIN_RULES);

/**
 * Structured personal data that a regex finds reliably: emails, IBANs (checksummed), card numbers
 * (Luhn), IPv4 addresses and phone numbers. Names, places and addresses need a model detector.
 */
export class RegexDetector implements Detector {
  readonly name = "regex";
  private rules: { type: string; re: RegExp; validate?: (m: string) => boolean; rank: number }[];

  constructor(options: RegexDetectorOptions = {}) {
    const builtins = options.builtins ?? (Object.keys(BUILTIN_RULES) as BuiltinType[]);
    const custom = (options.patterns ?? []).map((r, i) => ({ ...r, rank: -1000 + i }));
    const base = builtins.map((t) => ({ ...BUILTIN_RULES[t], rank: RANK.indexOf(t) }));
    this.rules = [...custom, ...base].map((r) => {
      const re =
        typeof r.pattern === "string"
          ? new RegExp(r.pattern, withGlobal(r.flags ?? "u"))
          : new RegExp(r.pattern.source, withGlobal(r.pattern.flags));
      return { type: r.type, re, validate: r.validate, rank: r.rank };
    });
  }

  async detect(text: string): Promise<Entity[]> {
    const found: (Entity & { start: number; end: number; rank: number })[] = [];
    for (const rule of this.rules) {
      for (const m of text.matchAll(rule.re)) {
        if (!m[0] || (rule.validate && !rule.validate(m[0]))) continue;
        found.push({
          type: rule.type,
          text: m[0],
          start: m.index,
          end: m.index + m[0].length,
          source: this.name,
          rank: rule.rank,
        });
      }
    }
    // Longer span wins; on a tie, the higher-priority rule.
    const kept: typeof found = [];
    for (const e of found.sort((a, b) => b.end - b.start - (a.end - a.start) || a.rank - b.rank)) {
      if (kept.every((k) => e.end <= k.start || k.end <= e.start)) kept.push(e);
    }
    return kept
      .sort((a, b) => a.start - b.start)
      .map(({ rank: _rank, ...e }) => e);
  }
}

function withGlobal(flags: string): string {
  return flags.includes("g") ? flags : flags + "g";
}
