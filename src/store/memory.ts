import { formatToken, type Token } from "../tokens.js";
import type { VaultEntry, VaultStore } from "../types.js";

/** In-process vault. Gone when the process exits; good for tests and one-off scripts. */
export class MemoryStore implements VaultStore {
  private byKey = new Map<string, VaultEntry>();
  private byToken = new Map<Token, VaultEntry>();
  private counters = new Map<string, number>();

  async getOrCreate(type: string, key: string, value: string): Promise<Token> {
    const id = `${type}\u0000${key}`;
    const existing = this.byKey.get(id);
    if (existing) return existing.token;
    const n = (this.counters.get(type) ?? 0) + 1;
    const token = formatToken(type, n);
    const entry: VaultEntry = { token, type, n, value, key };
    this.counters.set(type, n);
    this.byKey.set(id, entry);
    this.byToken.set(token, entry);
    return token;
  }

  async lookup(tokens: Token[]): Promise<Map<Token, string>> {
    const out = new Map<Token, string>();
    for (const t of tokens) {
      const e = this.byToken.get(t);
      if (e) out.set(t, e.value);
    }
    return out;
  }

  async entries(): Promise<VaultEntry[]> {
    return [...this.byToken.values()].sort((a, b) =>
      a.type === b.type ? a.n - b.n : a.type < b.type ? -1 : 1,
    );
  }
}
