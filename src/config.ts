import { readFileSync } from "node:fs";
import { Vieta, type VietaOptions } from "./vieta.js";
import { HttpDetector } from "./detectors/http.js";
import { LlmDetector } from "./detectors/llm.js";
import { RegexDetector, type BuiltinType, type PatternRule } from "./detectors/regex.js";
import { MemoryStore } from "./store/memory.js";
import { SqliteStore } from "./store/sqlite.js";
import type { Detector } from "./types.js";

/** Optional JSON file (VIETA_CONFIG) for things that don't fit in env vars. */
export interface FileConfig {
  allowlist?: string[];
  aliases?: Record<string, Record<string, string>>;
  patterns?: { type: string; pattern: string; flags?: string }[];
  builtins?: BuiltinType[];
  nameTypes?: string[];
  matchKnownValues?: boolean;
  /** Types the GLiNER sidecar is asked for. */
  glinerTypes?: string[];
  /** Type -> description for the LLM detector. */
  llmTypes?: Record<string, string>;
}

export interface ServerConfig {
  host: string;
  port: number;
  /** Required in x-vieta-key for anonymize, check and the proxy, when set. */
  apiKey?: string;
  /** Required in x-vieta-reveal-key for deanonymize and reveal. Unset: those endpoints are off. */
  revealKey?: string;
  upstreamUrl?: string;
  upstreamKey?: string;
  systemHint: boolean;
}

const list = (s: string | undefined) =>
  (s ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

export function loadFileConfig(env: NodeJS.ProcessEnv = process.env): FileConfig {
  const path = env.VIETA_CONFIG;
  if (!path) return {};
  return JSON.parse(readFileSync(path, "utf8")) as FileConfig;
}

/** Builds a Vieta from VIETA_* environment variables (see README). */
export function vietaFromEnv(env: NodeJS.ProcessEnv = process.env): Vieta {
  const file = loadFileConfig(env);
  const dbPath = env.VIETA_DB ?? "vieta.db";
  const store = dbPath === ":memory:" ? new MemoryStore() : new SqliteStore(dbPath);

  const detectors: Detector[] = [];
  for (const name of list(env.VIETA_DETECTORS ?? "regex")) {
    if (name === "regex") {
      detectors.push(
        new RegexDetector({
          builtins: file.builtins,
          patterns: file.patterns as PatternRule[] | undefined,
        }),
      );
    } else if (name === "gliner") {
      detectors.push(
        new HttpDetector({
          name: "gliner",
          url: env.VIETA_GLINER_URL ?? "http://localhost:8001",
          types: file.glinerTypes,
        }),
      );
    } else if (name === "llm") {
      const model = env.VIETA_LLM_MODEL;
      if (!model) throw new Error("VIETA_DETECTORS includes llm: set VIETA_LLM_MODEL (e.g. qwen2.5:7b)");
      detectors.push(
        new LlmDetector({
          baseURL: env.VIETA_LLM_BASE_URL ?? "http://localhost:11434/v1",
          model,
          apiKey: env.VIETA_LLM_API_KEY,
          types: file.llmTypes,
          jsonMode: env.VIETA_LLM_JSON_MODE !== "0",
        }),
      );
    } else {
      throw new Error(`Unknown detector "${name}" in VIETA_DETECTORS (use regex, gliner, llm)`);
    }
  }

  const options: VietaOptions = {
    store,
    detectors,
    allowlist: [...(file.allowlist ?? []), ...list(env.VIETA_ALLOWLIST)],
    aliases: file.aliases,
    nameTypes: file.nameTypes,
    matchKnownValues: file.matchKnownValues,
  };
  return new Vieta(options);
}

export function serverConfigFromEnv(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  return {
    host: env.HOST ?? "127.0.0.1",
    port: Number(env.PORT ?? 8787),
    apiKey: env.VIETA_API_KEY || undefined,
    revealKey: env.VIETA_REVEAL_KEY || undefined,
    upstreamUrl: env.VIETA_UPSTREAM_URL || undefined,
    upstreamKey: env.VIETA_UPSTREAM_API_KEY || undefined,
    systemHint: env.VIETA_SYSTEM_HINT !== "0",
  };
}
