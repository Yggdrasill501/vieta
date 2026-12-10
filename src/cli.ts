#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

// node:sqlite still prints an ExperimentalWarning on Node 22/23; it is stable enough for this use.
const emitWarning = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  if (String(warning).includes("SQLite is an experimental feature")) return;
  return (emitWarning as (...a: unknown[]) => void)(warning, ...rest);
}) as typeof process.emitWarning;

const VERSION = "0.1.0";

const HELP = `vieta ${VERSION} - let AI work on your data without seeing who it is about

Usage:
  vieta serve                 HTTP API + OpenAI-compatible proxy (PORT, default 8787)
  vieta mcp [--allow-reveal]  MCP server over stdio
  vieta anonymize [file]      Anonymise a file or stdin, print the result
  vieta deanonymize [file]    Put real values back (trusted side only)
  vieta check [file]          Exit 1 if the text contains known real values

Configuration is by environment variable; see the README. The main ones:
  VIETA_DB           vault file (default ./vieta.db, ":memory:" for none)
  VIETA_DETECTORS    regex,gliner,llm (default regex)
  VIETA_LLM_MODEL    model for the llm detector, e.g. qwen2.5:7b on Ollama
  VIETA_UPSTREAM_URL where the proxy forwards, e.g. https://api.openai.com/v1
`;

async function input(file: string | undefined): Promise<string> {
  if (file && file !== "-") return readFileSync(file, "utf8");
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      "allow-reveal": { type: "boolean" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });
  const [command, file] = positionals;
  if (values.version) return console.log(VERSION);
  if (values.help || !command) return console.log(HELP);

  const { vietaFromEnv, serverConfigFromEnv } = await import("./config.js");
  const vieta = vietaFromEnv();

  switch (command) {
    case "serve": {
      const { createServer } = await import("./server.js");
      const config = serverConfigFromEnv();
      const server = createServer(vieta, config);
      server.listen(config.port, config.host, () => {
        console.log(`vieta listening on http://${config.host}:${config.port}`);
        console.log(`  detectors: ${vieta.detectors.map((d) => d.name).join(", ") || "none"}`);
        console.log(`  proxy: ${config.upstreamUrl ? `-> ${config.upstreamUrl}` : "off (set VIETA_UPSTREAM_URL)"}`);
        console.log(`  reveal: ${config.revealKey ? "on (x-vieta-reveal-key)" : "off"}`);
        if (!config.apiKey && config.host !== "127.0.0.1" && config.host !== "localhost") {
          console.warn("  warning: listening beyond localhost without VIETA_API_KEY");
        }
      });
      const stop = () => server.close(() => vieta.close().then(() => process.exit(0)));
      process.on("SIGINT", stop);
      process.on("SIGTERM", stop);
      return;
    }
    case "mcp": {
      const { runMcpStdio } = await import("./mcp.js");
      await runMcpStdio(vieta, { allowReveal: values["allow-reveal"], version: VERSION });
      return;
    }
    case "anonymize": {
      process.stdout.write((await vieta.anonymize(await input(file))).text);
      break;
    }
    case "deanonymize": {
      process.stdout.write(await vieta.deanonymize(await input(file)));
      break;
    }
    case "check": {
      const result = await vieta.check(await input(file));
      if (result.clean) console.log("clean");
      else {
        console.log(`contains real values for ${result.leaks.join(", ")}`);
        process.exitCode = 1;
      }
      break;
    }
    default:
      console.error(`unknown command "${command}"\n`);
      console.log(HELP);
      process.exitCode = 2;
  }
  await vieta.close();
}

main().catch((err: unknown) => {
  console.error(`vieta: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
