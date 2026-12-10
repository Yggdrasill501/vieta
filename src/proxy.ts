import type { Vieta } from "./vieta.js";

/**
 * OpenAI-compatible proxy pieces. The caller is the trusted side (your app): requests are
 * anonymised before they go upstream, and responses are de-anonymised on the way back.
 * The upstream model only ever sees tokens.
 */

export const SYSTEM_HINT =
  "Some values in this conversation are replaced by placeholders such as [[PERSON_1]] or [[EMAIL_2]]. " +
  "The same placeholder always means the same value. Keep placeholders exactly as written when you refer to them, " +
  "and do not guess or invent the real values.";

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

interface ChatMessage {
  role?: string;
  content?: Json;
  tool_calls?: { function?: { arguments?: string } }[];
  [k: string]: Json | undefined | { function?: { arguments?: string } }[];
}

async function anonymizeJsonLeaves(vieta: Vieta, value: Json): Promise<Json> {
  if (typeof value === "string") return (await vieta.anonymize(value)).text;
  if (Array.isArray(value)) return Promise.all(value.map((v) => anonymizeJsonLeaves(vieta, v)));
  if (value && typeof value === "object") {
    const out: { [k: string]: Json } = {};
    for (const [k, v] of Object.entries(value)) out[k] = await anonymizeJsonLeaves(vieta, v);
    return out;
  }
  return value;
}

async function anonymizeArguments(vieta: Vieta, args: string): Promise<string> {
  try {
    return JSON.stringify(await anonymizeJsonLeaves(vieta, JSON.parse(args) as Json));
  } catch {
    return (await vieta.anonymize(args)).text;
  }
}

/** Anonymises every message's text, text parts and tool-call arguments; adds the placeholder hint. */
export async function anonymizeChatRequest(
  vieta: Vieta,
  body: Record<string, unknown>,
  options: { systemHint?: boolean } = {},
): Promise<Record<string, unknown>> {
  const messages = Array.isArray(body.messages) ? (body.messages as ChatMessage[]) : [];
  const out: ChatMessage[] = [];
  for (const m of messages) {
    const copy: ChatMessage = { ...m };
    if (typeof m.content === "string") {
      copy.content = (await vieta.anonymize(m.content)).text;
    } else if (Array.isArray(m.content)) {
      copy.content = await Promise.all(
        m.content.map(async (part) => {
          if (part && typeof part === "object" && !Array.isArray(part) && typeof part.text === "string") {
            return { ...part, text: (await vieta.anonymize(part.text)).text };
          }
          return part;
        }),
      );
    }
    if (Array.isArray(m.tool_calls)) {
      copy.tool_calls = await Promise.all(
        m.tool_calls.map(async (tc) =>
          typeof tc?.function?.arguments === "string"
            ? { ...tc, function: { ...tc.function, arguments: await anonymizeArguments(vieta, tc.function.arguments) } }
            : tc,
        ),
      );
    }
    out.push(copy);
  }
  if (options.systemHint ?? true) {
    const first = out[0];
    if (first && (first.role === "system" || first.role === "developer") && typeof first.content === "string") {
      out[0] = { ...first, content: `${first.content}\n\n${SYSTEM_HINT}` };
    } else {
      out.unshift({ role: "system", content: SYSTEM_HINT });
    }
  }
  return { ...body, messages: out };
}

/** Puts real values back into a non-streaming chat completion. */
export async function deanonymizeChatResponse(
  vieta: Vieta,
  json: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const choices = Array.isArray(json.choices) ? json.choices : [];
  const out = await Promise.all(
    choices.map(async (c: { message?: ChatMessage }) => {
      const msg = c?.message;
      if (!msg) return c;
      const copy: ChatMessage = { ...msg };
      if (typeof msg.content === "string") copy.content = await vieta.deanonymize(msg.content);
      if (Array.isArray(msg.tool_calls)) {
        copy.tool_calls = await Promise.all(
          msg.tool_calls.map(async (tc) =>
            typeof tc?.function?.arguments === "string"
              ? {
                  ...tc,
                  function: {
                    ...tc.function,
                    arguments: await vieta.deanonymize(tc.function.arguments, { escape: "json" }),
                  },
                }
              : tc,
          ),
        );
      }
      return { ...c, message: copy };
    }),
  );
  return { ...json, choices: out };
}

/** A token may arrive split across chunks ("[[PER" + "SON_1]]"); hold back what could still become one. */
const PARTIAL_TOKEN_AT_END = /\[(?:\[[A-Z0-9_]*\]?)?$/;

export function safeSplit(buf: string): number {
  const m = PARTIAL_TOKEN_AT_END.exec(buf);
  if (!m || buf.length - m.index > 80) return buf.length;
  return m.index;
}

/** De-anonymises streamed text per key (choice, tool call), never cutting a token in half. */
export class StreamDeanonymizer {
  private buffers = new Map<string, string>();
  constructor(private vieta: Vieta) {}

  async push(key: string, text: string, escape?: "json"): Promise<string> {
    const buf = (this.buffers.get(key) ?? "") + text;
    const cut = safeSplit(buf);
    this.buffers.set(key, buf.slice(cut));
    return cut === 0 ? "" : this.vieta.deanonymize(buf.slice(0, cut), { escape });
  }

  async flush(key: string, escape?: "json"): Promise<string> {
    const buf = this.buffers.get(key) ?? "";
    this.buffers.delete(key);
    return buf ? this.vieta.deanonymize(buf, { escape }) : "";
  }

  pending(): string[] {
    return [...this.buffers.entries()].filter(([, v]) => v).map(([k]) => k);
  }
}

interface StreamChoice {
  index?: number;
  finish_reason?: string | null;
  delta?: {
    content?: string | null;
    tool_calls?: { index?: number; function?: { arguments?: string } }[];
  };
}

/**
 * Transforms an OpenAI-style SSE stream: feed it raw upstream text, get back SSE text to send on.
 * Call end() after the upstream closes.
 */
export class ChatStreamTransformer {
  private carry = "";
  private sd: StreamDeanonymizer;
  private last: Record<string, unknown> | null = null;

  constructor(vieta: Vieta) {
    this.sd = new StreamDeanonymizer(vieta);
  }

  async write(chunk: string): Promise<string> {
    this.carry += chunk.replace(/\r\n/g, "\n");
    let out = "";
    let idx: number;
    while ((idx = this.carry.indexOf("\n\n")) >= 0) {
      const event = this.carry.slice(0, idx);
      this.carry = this.carry.slice(idx + 2);
      out += await this.event(event);
    }
    return out;
  }

  async end(): Promise<string> {
    let out = "";
    if (this.carry.trim()) out += await this.event(this.carry);
    this.carry = "";
    out += await this.flushAll();
    return out;
  }

  private async flushAll(): Promise<string> {
    const keys = this.sd.pending();
    if (keys.length === 0 || !this.last) return "";
    const choices = new Map<number, StreamChoice>();
    for (const key of keys) {
      const [ci, kind, ti] = key.split(":");
      const index = Number(ci);
      const choice = choices.get(index) ?? { index, delta: {}, finish_reason: null };
      if (kind === "content") {
        choice.delta!.content = await this.sd.flush(key);
      } else {
        choice.delta!.tool_calls = [
          ...(choice.delta!.tool_calls ?? []),
          { index: Number(ti), function: { arguments: await this.sd.flush(key, "json") } },
        ];
      }
      choices.set(index, choice);
    }
    return `data: ${JSON.stringify({ ...this.last, choices: [...choices.values()] })}\n\n`;
  }

  private async event(event: string): Promise<string> {
    const lines = event.split("\n");
    const dataLines = lines.filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart());
    if (dataLines.length === 0) return event + "\n\n";
    const data = dataLines.join("\n");
    if (data === "[DONE]") return (await this.flushAll()) + "data: [DONE]\n\n";
    let json: Record<string, unknown> & { choices?: StreamChoice[] };
    try {
      json = JSON.parse(data);
    } catch {
      return event + "\n\n";
    }
    this.last = { ...json, choices: [] };
    for (const c of json.choices ?? []) {
      const ci = c.index ?? 0;
      const delta = c.delta ?? {};
      const done = Boolean(c.finish_reason);
      if (typeof delta.content === "string" || (done && this.sd.pending().includes(`${ci}:content`))) {
        let text = await this.sd.push(`${ci}:content`, delta.content ?? "");
        if (done) text += await this.sd.flush(`${ci}:content`);
        delta.content = text;
      }
      for (const tc of delta.tool_calls ?? []) {
        if (typeof tc.function?.arguments !== "string") continue;
        const key = `${ci}:tool:${tc.index ?? 0}`;
        tc.function.arguments = await this.sd.push(key, tc.function.arguments, "json");
      }
      if (done) {
        for (const key of this.sd.pending().filter((k) => k.startsWith(`${ci}:tool:`))) {
          const ti = Number(key.split(":")[2]);
          const rest = await this.sd.flush(key, "json");
          const calls = (delta.tool_calls ??= []);
          const existing = calls.find((t) => (t.index ?? 0) === ti);
          if (existing?.function) existing.function.arguments = (existing.function.arguments ?? "") + rest;
          else calls.push({ index: ti, function: { arguments: rest } });
        }
      }
      c.delta = delta;
    }
    return `data: ${JSON.stringify(json)}\n\n`;
  }
}
