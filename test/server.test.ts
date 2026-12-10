import assert from "node:assert/strict";
import { createServer as createHttp, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { Vieta, createServer, RegexDetector, type ServerConfig } from "../src/index.js";
import { safeSplit, SYSTEM_HINT } from "../src/proxy.js";

const listen = async (s: Server) => {
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
};

/** A fake upstream model that records what it saw and answers with whatever tokens it was sent. */
function fakeUpstream(seen: Record<string, unknown>[]) {
  return createHttp(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString()) as {
      stream?: boolean;
      messages: { role: string; content: string }[];
    };
    seen.push({ ...body, authorization: req.headers.authorization });
    const user = body.messages.at(-1)!.content;
    const token = /\[\[[A-Z_]+_\d+\]\]/.exec(user)?.[0] ?? "nobody";
    const reply = `Sure, I emailed ${token}.`;
    const args = JSON.stringify({ to: token });
    if (!body.stream) {
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          id: "c1",
          object: "chat.completion",
          choices: [
            {
              index: 0,
              finish_reason: "stop",
              message: {
                role: "assistant",
                content: reply,
                tool_calls: [{ id: "t1", type: "function", function: { name: "send", arguments: args } }],
              },
            },
          ],
        }),
      );
      return;
    }
    res.setHeader("content-type", "text/event-stream");
    // Split the reply so the token is cut across chunks: "...emailed [[EM" + "AIL_1]]."
    const cut = reply.indexOf(token) + 4;
    const pieces = [reply.slice(0, cut), reply.slice(cut)];
    for (const p of pieces) {
      res.write(`data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", choices: [{ index: 0, delta: { content: p }, finish_reason: null }] })}\n\n`);
    }
    const argCut = args.indexOf("[[") + 3;
    for (const a of [args.slice(0, argCut), args.slice(argCut)]) {
      res.write(
        `data: ${JSON.stringify({ id: "c1", choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: a } }] }, finish_reason: null }] })}\n\n`,
      );
    }
    res.write(`data: ${JSON.stringify({ id: "c1", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`);
    res.end("data: [DONE]\n\n");
  });
}

describe("HTTP server and proxy", () => {
  const seen: Record<string, unknown>[] = [];
  const upstream = fakeUpstream(seen);
  let server: Server;
  let base: string;

  before(async () => {
    const upstreamUrl = await listen(upstream);
    const config: ServerConfig = {
      host: "127.0.0.1",
      port: 0,
      apiKey: "k",
      revealKey: "rk",
      upstreamUrl: `${upstreamUrl}/v1`,
      systemHint: true,
    };
    server = createServer(new Vieta({ detectors: [new RegexDetector()] }), config);
    base = await listen(server);
  });
  after(() => {
    server.close();
    upstream.close();
  });

  const post = (path: string, body: unknown, headers: Record<string, string> = { "x-vieta-key": "k" }) =>
    fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

  it("requires the api key", async () => {
    const res = await post("/v1/anonymize", { text: "x" }, {});
    assert.equal(res.status, 401);
  });

  it("anonymizes and checks", async () => {
    const res = await post("/v1/anonymize", { text: "mail ana@firma.cz" });
    assert.deepEqual(await res.json(), { text: "mail [[EMAIL_1]]", tokens: ["[[EMAIL_1]]"], counts: { EMAIL: 1 } });
    const check = await post("/v1/check", { text: "ANA@firma.cz" });
    assert.deepEqual(await check.json(), { clean: false, leaks: ["[[EMAIL_1]]"] });
  });

  it("reveals only with the reveal key", async () => {
    assert.equal((await post("/v1/deanonymize", { text: "[[EMAIL_1]]" })).status, 401);
    const res = await post("/v1/deanonymize", { text: "to [[EMAIL_1]]" }, { "x-vieta-reveal-key": "rk" });
    assert.deepEqual(await res.json(), { text: "to ana@firma.cz" });
    const rev = await post("/v1/reveal", { tokens: ["[[EMAIL_1]]", "nope"] }, { "x-vieta-reveal-key": "rk" });
    assert.deepEqual(await rev.json(), { values: { "[[EMAIL_1]]": "ana@firma.cz" } });
  });

  it("proxies chat completions: upstream sees tokens, caller gets real values", async () => {
    const res = await post(
      "/v1/chat/completions",
      { model: "m", messages: [{ role: "user", content: "Email bob@corp.io the report" }] },
      { "x-vieta-key": "k", authorization: "Bearer sk-user" },
    );
    const json = (await res.json()) as { choices: { message: { content: string; tool_calls: { function: { arguments: string } }[] } }[] };
    assert.equal(json.choices[0]!.message.content, "Sure, I emailed bob@corp.io.");
    assert.deepEqual(JSON.parse(json.choices[0]!.message.tool_calls[0]!.function.arguments), { to: "bob@corp.io" });

    const sent = seen.at(-1) as { messages: { role: string; content: string }[]; authorization: string };
    assert.equal(sent.authorization, "Bearer sk-user");
    assert.deepEqual(sent.messages, [
      { role: "system", content: SYSTEM_HINT },
      { role: "user", content: "Email [[EMAIL_2]] the report" },
    ]);
    assert.ok(!JSON.stringify(seen).includes("bob@corp.io"));
  });

  it("streams, putting back tokens that were split across chunks", async () => {
    const res = await post("/v1/chat/completions", {
      model: "m",
      stream: true,
      messages: [{ role: "system", content: "Be brief." }, { role: "user", content: "ping ana@firma.cz" }],
    });
    const text = await res.text();
    const chunks = text
      .split("\n\n")
      .filter((e) => e.startsWith("data: ") && !e.includes("[DONE]"))
      .map((e) => JSON.parse(e.slice(6)) as { choices: { delta: { content?: string; tool_calls?: { function: { arguments: string } }[] } }[] });
    const content = chunks.map((c) => c.choices[0]?.delta.content ?? "").join("");
    const args = chunks.map((c) => c.choices[0]?.delta.tool_calls?.[0]?.function.arguments ?? "").join("");
    assert.equal(content, "Sure, I emailed ana@firma.cz.");
    assert.deepEqual(JSON.parse(args), { to: "ana@firma.cz" });
    assert.ok(text.trimEnd().endsWith("data: [DONE]"));
    const sent = seen.at(-1) as { messages: { content: string }[] };
    assert.equal(sent.messages[0]!.content, `Be brief.\n\n${SYSTEM_HINT}`);
  });
});

describe("safeSplit", () => {
  it("holds back only what could still become a token", () => {
    assert.equal(safeSplit("hello [[PERS"), 6);
    assert.equal(safeSplit("hello ["), 6);
    assert.equal(safeSplit("hello [[PERSON_1]"), 6);
    assert.equal(safeSplit("hello [[PERSON_1]] done"), 23);
    assert.equal(safeSplit("array[0] fine"), 13);
  });
});
