import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Vieta, RegexDetector } from "../src/index.js";
import { createMcpServer } from "../src/mcp.js";

async function connect(allowReveal: boolean) {
  const vieta = new Vieta({ detectors: [new RegexDetector()] });
  const server = createMcpServer(vieta, { allowReveal });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

const textOf = (r: unknown) => ((r as { content: { text: string }[] }).content[0]?.text ?? "");

describe("MCP server", () => {
  it("exposes anonymize and check, and no reveal by default", async () => {
    const client = await connect(false);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ["anonymize", "check"]);
    const anon = await client.callTool({ name: "anonymize", arguments: { text: "call +420 777 123 456" } });
    assert.equal(textOf(anon), "call [[PHONE_1]]");
    const check = await client.callTool({ name: "check", arguments: { text: "+420 777 123 456" } });
    assert.equal(textOf(check), "not clean: contains real values for [[PHONE_1]]");
    await client.close();
  });

  it("adds deanonymize only when allowed", async () => {
    const client = await connect(true);
    await client.callTool({ name: "anonymize", arguments: { text: "a@b.cz" } });
    const out = await client.callTool({ name: "deanonymize", arguments: { text: "to [[EMAIL_1]]" } });
    assert.equal(textOf(out), "to a@b.cz");
    await client.close();
  });
});
