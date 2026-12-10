import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import type { Vieta } from "./vieta.js";

export interface McpOptions {
  /**
   * Expose deanonymize. Off by default: an agent with this tool can see every real value, which
   * defeats the point. Turn it on only for an agent that is itself inside your trust boundary.
   */
  allowReveal?: boolean;
  version?: string;
}

const text = (s: string) => ({ content: [{ type: "text" as const, text: s }] });

export function createMcpServer(vieta: Vieta, options: McpOptions = {}): McpServer {
  const server = new McpServer({ name: "vieta", version: options.version ?? "0.1.0" });

  server.registerTool(
    "anonymize",
    {
      description:
        "Replace personal data (names, emails, phone numbers, addresses, IDs) in text with stable placeholders " +
        "like [[PERSON_1]]. Use it before sending text to any other model, tool or service. " +
        "The same value always gets the same placeholder.",
      inputSchema: { text: z.string().describe("Text that may contain personal data") },
    },
    async ({ text: input }) => text((await vieta.anonymize(input)).text),
  );

  server.registerTool(
    "check",
    {
      description:
        "Check whether text contains any real value that Vieta has already replaced. " +
        "Returns the placeholders whose real values appear, never the values. Run it before text leaves your system.",
      inputSchema: { text: z.string() },
    },
    async ({ text: input }) => {
      const result = await vieta.check(input);
      return text(
        result.clean ? "clean: no known real values found" : `not clean: contains real values for ${result.leaks.join(", ")}`,
      );
    },
  );

  if (options.allowReveal) {
    server.registerTool(
      "deanonymize",
      {
        description: "Put real values back in place of placeholders. Only for the trusted side of your system.",
        inputSchema: { text: z.string() },
      },
      async ({ text: input }) => text(await vieta.deanonymize(input)),
    );
  }

  return server;
}

export async function runMcpStdio(vieta: Vieta, options: McpOptions = {}): Promise<void> {
  const server = createMcpServer(vieta, options);
  await server.connect(new StdioServerTransport());
}
