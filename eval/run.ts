// Measures what Vieta catches with each detector setup, on eval/dataset.json.
//
//   bun eval/run.ts                      regex only + every model Ollama has
//   bun eval/run.ts qwen2.5:7b gemma3    regex only + just these models
//
// Env: OLLAMA_URL (default http://localhost:11434), EVAL_GLINER_URL (adds a GLiNER run), EVAL_VERBOSE=1
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HttpDetector, LlmDetector, MemoryStore, RegexDetector, Vieta, containsValue, type Detector } from "../src/index.js";

interface Pii {
  type: string;
  value: string;
}
interface Case {
  id: string;
  lang: string;
  text: string;
  pii: Pii[];
}

const dir = import.meta.dirname;
const { cases } = JSON.parse(readFileSync(join(dir, "dataset.json"), "utf8")) as { cases: Case[] };
const ollama = (process.env.OLLAMA_URL ?? "http://localhost:11434").replace(/\/+$/, "");
const verbose = process.env.EVAL_VERBOSE === "1";

/** A value leaks if it is still there; for names, if any word of 3+ letters is. */
function leaked(output: string, p: Pii): boolean {
  if (containsValue(output, p.value)) return true;
  if (p.type !== "PERSON") return false;
  return p.value.split(/\s+/).some((w) => w.length >= 3 && containsValue(output, w));
}

async function ollamaModels(): Promise<string[]> {
  try {
    const res = await fetch(`${ollama}/api/tags`, { signal: AbortSignal.timeout(3000) });
    const body = (await res.json()) as { models?: { name: string }[] };
    return (body.models ?? []).map((m) => m.name).filter((n) => !/embed|bge|minilm|nomic/i.test(n));
  } catch {
    return [];
  }
}

interface Run {
  name: string;
  detectors: () => Detector[];
}

interface Result {
  name: string;
  caught: number;
  total: number;
  byType: Record<string, { caught: number; total: number }>;
  leaks: { id: string; type: string; value: string }[];
  falseTokens: number;
  msPerText: number;
  errors: number;
}

async function evaluate(run: Run): Promise<Result> {
  const r: Result = { name: run.name, caught: 0, total: 0, byType: {}, leaks: [], falseTokens: 0, msPerText: 0, errors: 0 };
  let ms = 0;
  for (const c of cases) {
    // Fresh vault per text: no help from values seen in earlier texts.
    const vieta = new Vieta({ store: new MemoryStore(), detectors: run.detectors() });
    const t0 = performance.now();
    let out: string;
    try {
      out = (await vieta.anonymize(c.text)).text;
    } catch (err) {
      r.errors++;
      out = c.text; // a failed detector protects nothing
      if (verbose) console.error(`  ${run.name} ${c.id}: ${err instanceof Error ? err.message : err}`);
    }
    ms += performance.now() - t0;
    for (const p of c.pii) {
      const t = (r.byType[p.type] ??= { caught: 0, total: 0 });
      t.total++;
      r.total++;
      if (leaked(out, p)) r.leaks.push({ id: c.id, ...p });
      else {
        t.caught++;
        r.caught++;
      }
    }
    // Over-redaction: vault entries that match no labelled value (e.g. "Monday" or a company name).
    for (const e of await vieta.store.entries()) {
      const labelled = c.pii.some((p) => containsValue(p.value, e.value) || containsValue(e.value, p.value));
      if (!labelled) r.falseTokens++;
    }
    if (verbose) console.log(`\n[${run.name}] ${c.id}\n  ${out}`);
  }
  r.msPerText = ms / cases.length;
  return r;
}

const pct = (a: number, b: number) => (b === 0 ? "  -  " : `${Math.round((100 * a) / b)}%`.padStart(5));

async function main() {
  const asked = process.argv.slice(2);
  const models = asked.length > 0 ? asked : await ollamaModels();
  if (models.length === 0) {
    console.log(`No Ollama models found at ${ollama}. Start Ollama, or pass model names: bun eval/run.ts qwen2.5:7b\n`);
  }

  const runs: Run[] = [{ name: "regex only", detectors: () => [new RegexDetector()] }];
  if (process.env.EVAL_GLINER_URL) {
    const url = process.env.EVAL_GLINER_URL;
    runs.push({ name: "regex + gliner", detectors: () => [new RegexDetector(), new HttpDetector({ url, name: "gliner" })] });
  }
  for (const model of models) {
    runs.push({
      name: `regex + ${model}`,
      detectors: () => [new RegexDetector(), new LlmDetector({ baseURL: `${ollama}/v1`, model, timeoutMs: 300_000 })],
    });
  }

  const totalPii = cases.reduce((n, c) => n + c.pii.length, 0);
  console.log(`Vieta eval: ${cases.length} texts (en, cs, sk, de), ${totalPii} labelled values\n`);

  const results: Result[] = [];
  for (const run of runs) {
    process.stdout.write(`running ${run.name} ... `);
    const r = await evaluate(run);
    results.push(r);
    console.log(`${pct(r.caught, r.total).trim()} caught${r.errors ? `, ${r.errors} errors` : ""}`);
  }

  const types = [...new Set(cases.flatMap((c) => c.pii.map((p) => p.type)))];
  const w = Math.max(...results.map((r) => r.name.length), 10);
  console.log(`\n${"setup".padEnd(w)}  caught  ${types.map((t) => t.slice(0, 6).padStart(6)).join(" ")}  extra  s/text`);
  for (const r of results) {
    const cols = types.map((t) => pct(r.byType[t]?.caught ?? 0, r.byType[t]?.total ?? 0).padStart(6)).join(" ");
    console.log(
      `${r.name.padEnd(w)}  ${pct(r.caught, r.total)}   ${cols}  ${String(r.falseTokens).padStart(5)}  ${(r.msPerText / 1000).toFixed(1).padStart(6)}`,
    );
  }
  console.log(`\ncaught = labelled values gone from the output; extra = things tokenised that weren't labelled (over-redaction)`);

  for (const r of results) {
    if (r.leaks.length === 0) continue;
    console.log(`\nLeaked with ${r.name}:`);
    for (const l of r.leaks) console.log(`  ${l.id.padEnd(18)} ${l.type.padEnd(13)} ${l.value}`);
  }

  writeFileSync(join(dir, "results.json"), JSON.stringify({ date: new Date().toISOString(), results }, null, 2));
  console.log(`\nFull results in eval/results.json. EVAL_VERBOSE=1 shows each anonymised text.`);
}

await main();
