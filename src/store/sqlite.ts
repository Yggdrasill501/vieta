import { createRequire } from "node:module";
import type { DatabaseSync } from "node:sqlite";
import { formatToken, type Token } from "../tokens.js";
import type { VaultEntry, VaultStore } from "../types.js";

const require = createRequire(import.meta.url);

/**
 * File-backed vault on Node's built-in SQLite (no native dependencies).
 * Safe across processes sharing one file: token allocation runs in BEGIN IMMEDIATE.
 */
export class SqliteStore implements VaultStore {
  private db: DatabaseSync;

  constructor(path = "vieta.db") {
    const { DatabaseSync } = require("node:sqlite") as typeof import("node:sqlite");
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS vault_entries (
        token      TEXT PRIMARY KEY,
        type       TEXT NOT NULL,
        n          INTEGER NOT NULL,
        value      TEXT NOT NULL,
        key        TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        UNIQUE (type, key),
        UNIQUE (type, n)
      );
    `);
  }

  async getOrCreate(type: string, key: string, value: string): Promise<Token> {
    formatToken(type, 1); // throws on an invalid type before touching the db
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.db
        .prepare("SELECT token FROM vault_entries WHERE type = ? AND key = ?")
        .get(type, key) as { token: string } | undefined;
      if (existing) {
        this.db.exec("COMMIT");
        return existing.token as Token;
      }
      const { max } = this.db
        .prepare("SELECT MAX(n) AS max FROM vault_entries WHERE type = ?")
        .get(type) as { max: number | null };
      const n = (max ?? 0) + 1;
      const created = formatToken(type, n);
      this.db
        .prepare("INSERT INTO vault_entries (token, type, n, value, key) VALUES (?, ?, ?, ?, ?)")
        .run(created, type, n, value, key);
      this.db.exec("COMMIT");
      return created;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  async lookup(tokens: Token[]): Promise<Map<Token, string>> {
    const out = new Map<Token, string>();
    if (tokens.length === 0) return out;
    const stmt = this.db.prepare("SELECT value FROM vault_entries WHERE token = ?");
    for (const t of new Set(tokens)) {
      const row = stmt.get(t) as { value: string } | undefined;
      if (row) out.set(t, row.value);
    }
    return out;
  }

  async entries(): Promise<VaultEntry[]> {
    const rows = this.db
      .prepare("SELECT token, type, n, value, key FROM vault_entries ORDER BY type, n")
      .all() as unknown as VaultEntry[];
    return rows.map((r) => ({ ...r }));
  }

  close(): void {
    this.db.close();
  }
}
