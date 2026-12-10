import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { Vieta, HttpDetector, LlmDetector, parseEntities, RegexDetector } from "../src/index.js";

describe("RegexDetector", () => {
  const d = new RegexDetector();
  const types = async (text: string) => (await d.detect(text)).map((e) => [e.type, e.text]);

  it("finds emails, phones, IBANs, cards and IPs", async () => {
    assert.deepEqual(
      await types(
        "Mail jana.novakova@seznam.cz or call +420 603 123 456. IBAN CZ65 0800 0000 1920 0014 5399, card 4111 1111 1111 1111, from 192.168.1.20.",
      ),
      [
        ["EMAIL", "jana.novakova@seznam.cz"],
        ["PHONE", "+420 603 123 456"],
        ["IBAN", "CZ65 0800 0000 1920 0014 5399"],
        ["CREDIT_CARD", "4111 1111 1111 1111"],
        ["IP_ADDRESS", "192.168.1.20"],
      ],
    );
  });

  it("drops numbers that fail their checksum and things that are not phones", async () => {
    assert.deepEqual(await types("IBAN CZ65 0800 0000 1920 0014 5398, card 4111 1111 1111 1112"), []);
    assert.deepEqual(await types("On 2026-12-10 we sold 1500 units for 12.50"), []);
    assert.deepEqual(await types("version 1.2.3.4.5"), []);
  });

  it("takes custom patterns before the built-ins", async () => {
    const custom = new RegexDetector({ builtins: ["EMAIL"], patterns: [{ type: "EMPLOYEE_ID", pattern: "EMP-\\d{6}" }] });
    const found = await custom.detect("Badge EMP-004211, mail a@b.io");
    assert.deepEqual(
      found.map((e) => [e.type, e.text]),
      [
        ["EMPLOYEE_ID", "EMP-004211"],
        ["EMAIL", "a@b.io"],
      ],
    );
  });

  it("works end to end in a Vieta", async () => {
    const b = new Vieta({ detectors: [d] });
    const res = await b.anonymize("Write to jana@example.com, then jana@example.com again");
    assert.equal(res.text, "Write to [[EMAIL_1]], then [[EMAIL_1]] again");
  });
});

describe("parseEntities", () => {
  it("tolerates code fences and junk", () => {
    assert.deepEqual(parseEntities('```json\n{"entities":[{"type":"person","text":" Eva "},{"type":1}]}\n```'), [
      { type: "PERSON", text: "Eva" },
    ]);
    assert.deepEqual(parseEntities("no json here"), []);
  });
});

describe("model detectors over HTTP", () => {
  let server: Server;
  let url: string;
  const seen: { path: string; body: Record<string, unknown> }[] = [];

  before(async () => {
    server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      seen.push({ path: req.url ?? "", body });
      res.setHeader("content-type", "application/json");
      if (req.url === "/detect") {
        res.end(JSON.stringify({ entities: [{ type: "PERSON", text: "Karel Čapek", start: 0, end: 11 }] }));
      } else {
        // An OpenAI-style reply that includes a hallucinated name not in the text.
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: '{"entities":[{"type":"PERSON","text":"Karel Čapek"},{"type":"PERSON","text":"Josef Lada"},{"type":"FOOD","text":"knedlík"}]}',
                },
              },
            ],
          }),
        );
      }
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => server.close());

  it("HttpDetector posts text and types", async () => {
    const d = new HttpDetector({ url, types: ["PERSON"], name: "gliner" });
    const found = await d.detect("Karel Čapek wrote R.U.R.");
    assert.equal(found[0]?.text, "Karel Čapek");
    assert.equal(found[0]?.source, "gliner");
    assert.deepEqual(seen.at(-1), { path: "/detect", body: { text: "Karel Čapek wrote R.U.R.", types: ["PERSON"] } });
  });

  it("LlmDetector keeps only values that are really in the text and of known types", async () => {
    const d = new LlmDetector({ baseURL: `${url}/v1`, model: "qwen2.5:7b" });
    const found = await d.detect("karel capek wrote R.U.R. and liked knedlík");
    assert.deepEqual(
      found.map((e) => e.text),
      ["Karel Čapek"],
    );
    const req = seen.at(-1)!;
    assert.equal(req.path, "/v1/chat/completions");
    assert.equal(req.body.model, "qwen2.5:7b");
    assert.deepEqual(req.body.response_format, { type: "json_object" });
  });
});
