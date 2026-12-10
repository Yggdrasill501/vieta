import type { Token } from "./tokens.js";

/** A piece of personal data a detector found. Offsets are optional: Vieta matches on values. */
export interface Entity {
  type: string;
  text: string;
  start?: number;
  end?: number;
  score?: number;
  /** Which detector found it, for debugging. */
  source?: string;
}

/** Anything that can find personal data in text: regexes, a GLiNER sidecar, a local LLM, your own code. */
export interface Detector {
  readonly name: string;
  detect(text: string): Promise<Entity[]>;
}

export interface VaultEntry {
  token: Token;
  type: string;
  n: number;
  /** The first spelling the vault saw, after alias resolution. */
  value: string;
  /** normalizeValue(value): what matching uses. */
  key: string;
}

/**
 * Where token <-> real value pairs live. This is the only place real values are stored,
 * so it belongs inside your own trust boundary.
 */
export interface VaultStore {
  /** Same (type, key) -> same token; a new key takes the next number for its type. Must be atomic. */
  getOrCreate(type: string, key: string, value: string): Promise<Token>;
  /** Real values for the tokens that exist. */
  lookup(tokens: Token[]): Promise<Map<Token, string>>;
  /** Every entry, ordered by type then number. */
  entries(): Promise<VaultEntry[]>;
  close?(): Promise<void> | void;
}
