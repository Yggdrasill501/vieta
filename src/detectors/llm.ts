import { containsValue } from "../text.js";
import type { Detector, Entity } from "../types.js";

export const DEFAULT_LLM_TYPES: Record<string, string> = {
  PERSON: "full or partial names of people (not job titles, not company names)",
  LOCATION: "cities, towns, villages, regions and countries tied to a person",
  ADDRESS: "street addresses, house numbers, postal codes",
  EMAIL: "email addresses",
  PHONE: "phone numbers",
  ID_NUMBER: "national ID, passport, tax, insurance, licence or account numbers",
  DATE_OF_BIRTH: "a person's date of birth",
};

export interface LlmDetectorOptions {
  /**
   * Any OpenAI-compatible endpoint. Run it inside your trust boundary: Ollama
   * (http://localhost:11434/v1), vLLM, LM Studio, llama.cpp server.
   */
  baseURL: string;
  model: string;
  apiKey?: string;
  /** Type -> description the model is given. Default: DEFAULT_LLM_TYPES. */
  types?: Record<string, string>;
  timeoutMs?: number;
  /** Ask for JSON mode (response_format). Turn off for servers that reject it. Default true. */
  jsonMode?: boolean;
}

/**
 * Asks a local LLM to find personal data. Good at names and addresses in messy text that regexes and
 * small NER models miss. Every value it returns is checked against the text, so a hallucinated name is dropped.
 */
export class LlmDetector implements Detector {
  readonly name = "llm";
  private opts: LlmDetectorOptions;
  private types: Record<string, string>;

  constructor(opts: LlmDetectorOptions) {
    this.opts = opts;
    this.types = opts.types ?? DEFAULT_LLM_TYPES;
  }

  private prompt(): string {
    const list = Object.entries(this.types)
      .map(([type, desc]) => `- ${type}: ${desc}`)
      .join("\n");
    return [
      "You find personal data in text so it can be removed before another AI reads it.",
      "Types:",
      list,
      "",
      'Reply with JSON only: {"entities": [{"type": "PERSON", "text": "..."}]}.',
      "Copy each value exactly as it is written in the text, one entry per distinct value.",
      "If there is nothing, reply {\"entities\": []}. When unsure, include it: missing personal data is worse than an extra entry.",
    ].join("\n");
  }

  async detect(text: string): Promise<Entity[]> {
    const url = this.opts.baseURL.replace(/\/+$/, "") + "/chat/completions";
    const body: Record<string, unknown> = {
      model: this.opts.model,
      temperature: 0,
      messages: [
        { role: "system", content: this.prompt() },
        { role: "user", content: text },
      ],
    };
    if (this.opts.jsonMode ?? true) body.response_format = { type: "json_object" };
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(this.opts.apiKey ? { authorization: `Bearer ${this.opts.apiKey}` } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 120_000),
    });
    if (!res.ok) throw new Error(`llm detector returned HTTP ${res.status}`);
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const content = data.choices?.[0]?.message?.content ?? "";
    return parseEntities(content)
      .filter((e) => e.type in this.types && containsValue(text, e.text))
      .map((e) => ({ ...e, source: this.name }));
  }
}

/** Pulls {"entities": [...]} out of a model reply, tolerating code fences and chatter around it. */
export function parseEntities(content: string): Entity[] {
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start < 0 || end <= start) return [];
  try {
    const parsed = JSON.parse(content.slice(start, end + 1)) as { entities?: unknown };
    if (!Array.isArray(parsed.entities)) return [];
    return parsed.entities.flatMap((e): Entity[] => {
      if (!e || typeof e !== "object") return [];
      const { type, text } = e as { type?: unknown; text?: unknown };
      if (typeof type !== "string" || typeof text !== "string" || !text.trim()) return [];
      return [{ type: type.trim().toUpperCase(), text: text.trim() }];
    });
  } catch {
    return [];
  }
}
