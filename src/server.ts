import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import type { Vieta } from "./vieta.js";
import type { ServerConfig } from "./config.js";
import { anonymizeChatRequest, ChatStreamTransformer, deanonymizeChatResponse } from "./proxy.js";
import { isToken, type Token } from "./tokens.js";
import type { Entity } from "./types.js";

const MAX_BODY = 5 * 1024 * 1024;

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const json = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(json) });
  res.end(json);
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, "body too large");
    chunks.push(chunk as Buffer);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    return body as Record<string, unknown>;
  } catch {
    throw new HttpError(400, "body must be a JSON object");
  }
}

function sameSecret(given: string | string[] | undefined, expected: string): boolean {
  if (typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function requireText(body: Record<string, unknown>): string {
  if (typeof body.text !== "string") throw new HttpError(400, '"text" must be a string');
  return body.text;
}

/**
 * The HTTP surface:
 *   POST /v1/anonymize          {text, entities?} -> {text, tokens, counts}
 *   POST /v1/check              {text}            -> {clean, leaks}
 *   POST /v1/deanonymize        {text}            -> {text}           (reveal key)
 *   POST /v1/reveal             {tokens}          -> {values}         (reveal key)
 *   POST /v1/chat/completions   OpenAI-compatible proxy               (VIETA_UPSTREAM_URL)
 *   GET  /v1/models             passed through to the upstream
 *   GET  /healthz
 */
export function createServer(vieta: Vieta, config: ServerConfig): Server {
  const authorize = (req: IncomingMessage) => {
    if (config.apiKey && !sameSecret(req.headers["x-vieta-key"], config.apiKey)) {
      throw new HttpError(401, "missing or wrong x-vieta-key");
    }
  };
  const authorizeReveal = (req: IncomingMessage) => {
    if (!config.revealKey) {
      throw new HttpError(403, "revealing is off: set VIETA_REVEAL_KEY to enable deanonymize and reveal");
    }
    if (!sameSecret(req.headers["x-vieta-reveal-key"], config.revealKey)) {
      throw new HttpError(401, "missing or wrong x-vieta-reveal-key");
    }
  };

  const upstream = (path: string) => {
    if (!config.upstreamUrl) throw new HttpError(404, "proxy is off: set VIETA_UPSTREAM_URL");
    return config.upstreamUrl.replace(/\/+$/, "") + path;
  };
  const upstreamHeaders = (req: IncomingMessage): Record<string, string> => {
    const auth = config.upstreamKey ? `Bearer ${config.upstreamKey}` : req.headers.authorization;
    return { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) };
  };

  async function chat(req: IncomingMessage, res: ServerResponse) {
    authorize(req);
    const body = await readJson(req);
    const anonymized = await anonymizeChatRequest(vieta, body, { systemHint: config.systemHint });
    const up = await fetch(upstream("/chat/completions"), {
      method: "POST",
      headers: upstreamHeaders(req),
      body: JSON.stringify(anonymized),
    });
    if (!up.ok || !up.body) {
      const text = await up.text();
      res.writeHead(up.status, { "content-type": up.headers.get("content-type") ?? "application/json" });
      res.end(text);
      return;
    }
    if (body.stream === true) {
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      const t = new ChatStreamTransformer(vieta);
      const decoder = new TextDecoder();
      for await (const chunk of up.body as unknown as AsyncIterable<Uint8Array>) {
        const out = await t.write(decoder.decode(chunk, { stream: true }));
        if (out) res.write(out);
      }
      const rest = await t.end();
      if (rest) res.write(rest);
      res.end();
      return;
    }
    const json = (await up.json()) as Record<string, unknown>;
    send(res, 200, await deanonymizeChatResponse(vieta, json));
  }

  async function route(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://localhost");
    const key = `${req.method} ${url.pathname}`;
    switch (key) {
      case "GET /healthz":
        return send(res, 200, { ok: true, detectors: vieta.detectors.map((d) => d.name) });
      case "POST /v1/anonymize": {
        authorize(req);
        const body = await readJson(req);
        const entities = Array.isArray(body.entities) ? (body.entities as Entity[]) : undefined;
        return send(res, 200, await vieta.anonymize(requireText(body), entities));
      }
      case "POST /v1/check": {
        authorize(req);
        return send(res, 200, await vieta.check(requireText(await readJson(req))));
      }
      case "POST /v1/deanonymize": {
        authorizeReveal(req);
        return send(res, 200, { text: await vieta.deanonymize(requireText(await readJson(req))) });
      }
      case "POST /v1/reveal": {
        authorizeReveal(req);
        const body = await readJson(req);
        if (!Array.isArray(body.tokens) || !body.tokens.every((t) => typeof t === "string")) {
          throw new HttpError(400, '"tokens" must be an array of strings');
        }
        const tokens = (body.tokens as string[]).filter(isToken) as Token[];
        return send(res, 200, { values: await vieta.reveal(tokens) });
      }
      case "POST /v1/chat/completions":
        return chat(req, res);
      case "GET /v1/models": {
        authorize(req);
        const up = await fetch(upstream("/models"), { headers: upstreamHeaders(req) });
        res.writeHead(up.status, { "content-type": up.headers.get("content-type") ?? "application/json" });
        res.end(await up.text());
        return;
      }
      default:
        throw new HttpError(404, `no route for ${key}`);
    }
  }

  return createHttpServer((req, res) => {
    route(req, res).catch((err: unknown) => {
      const status = err instanceof HttpError ? err.status : 500;
      // Never echo request bodies or values in errors: they may hold the very data we protect.
      const message = err instanceof HttpError ? err.message : "internal error";
      if (status === 500) console.error("vieta: request failed:", err instanceof Error ? err.name + ": " + err.message : "unknown error");
      if (res.headersSent) res.end();
      else send(res, status, { error: message });
    });
  });
}
