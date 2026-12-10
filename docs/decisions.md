# Decisions

Why Vieta looks the way it does. Newest first; change a decision by adding a dated entry, not by rewriting history.

## 2026-12-10: Logo: the red bar alone, for now

The logo is just the red bar: tilted 6°, both ends cut parallel, `#E10600`, used on its own next to the name in plain text. A wordmark (the bar next to "vieta" in Poppins Bold with a red vaporwave glitch) exists in `assets/logo/wordmark*.svg` but is not used for now. The classical bust with the bar across its eyes stays in `assets/logo/logo*.svg` but is shelved for now. `assets/logo/build.py` generates the SVGs, `render.mjs` the PNGs and `preview.png`.

## 2026-12-10: Renamed to Vieta

The project was called Blinder. Web checks during naming (not trademark searches) turned up clashes: blinder.ai belongs to Blinder, an AI security / IP-protection company for law firms (out of stealth 2024), and there is an open-source `blinder` proxy on GitHub. The obvious privacy words were no better: Veil (VEIL.AI anonymises health data; helloveil.com tokenises text before LLMs), Blindfold (an open-source PII SDK for LLMs), Redact/Redacta (a drop-in PII-scrubbing proxy). The PII-proxy space is crowded, so the name had to be ownable and carry a story.

**Vieta** is the Latin name of François Viète (1540–1603):
- He introduced letters for numbers in algebra (vowels for unknowns, consonants for knowns): work on stand-ins, substitute the real values back at the end. That is exactly what the vault does.
- Vieta's formulas give the sum and product of a polynomial's roots without solving for the roots: relations preserved, values never seen. That is the token relation map on the roadmap.
- He was Henri IV's codebreaker and cracked Spain's cipher so thoroughly that Philip II complained to the Pope about sorcery.

Easy to say and spell from hearing it. `vieta` was free on npm and PyPI; no AI/privacy product of that name turned up in a web search (not a trademark search; check the registers before spending on the brand). The bust-with-red-bar logo stays (a historical figure's bust fits); only the wordmark changed.

Renamed everywhere: npm package and CLI `vieta`, class `Vieta`, env vars `VIETA_*`, headers `x-vieta-key` / `x-vieta-reveal-key`, default vault `vieta.db`, Python sidecar `vieta-gliner`, Docker image `ghcr.io/yggdrasill501/vieta`, Homebrew tap `yggdrasill501/homebrew-vieta`. The GitHub repo should be renamed to `Yggdrasill501/vieta` (GitHub redirects the old URL).

## 2026-12-10: Distribution: Homebrew, npm, GitHub (binaries + Docker)

All four channels, all fed by one tag push (`.github/workflows/release.yml`):

| Channel | What ships | Who it's for | Status |
| --- | --- | --- | --- |
| **GitHub Releases** | Compiled binaries for macOS (arm64, x64), Linux (x64, arm64), Windows (x64) + `SHA256SUMS` | Everyone; Homebrew installs from these | Workflow ready, needs first tag |
| **GitHub Packages (ghcr.io)** | Docker image `ghcr.io/yggdrasill501/vieta`, amd64 + arm64, binary on Debian slim | Servers, `docker compose`, the headline install for the proxy | Workflow ready, needs first tag |
| **Homebrew** | Own tap `Yggdrasill501/homebrew-vieta`, formula in `packaging/homebrew/vieta.rb` | Mac and Linux CLI users, MCP config with a plain `vieta` command | Needs the tap repo; checksums copied per release (automate later) |
| **npm** | `vieta`: the TypeScript library + `npx vieta mcp` | TS/JS developers; MCP clients that expect `npx` | Gated by repo variable `PUBLISH_NPM=true` and secret `NPM_TOKEN` |

Notes:
- `vieta` on npm is taken (an empty 0.0.0 placeholder), hence `vieta`. **Publish `vieta` soon**: the README already tells people to `npx vieta`, and an unclaimed name can be squatted.
- Homebrew core (no tap) wants an established project (stars, forks, real users) and frowns on authors submitting brand-new projects. Revisit once there is traction.
- A pip package is a later option for Python users (thin client for the HTTP API).

## 2026-12-10: Runtime: Bun

Bun is the dev runtime, test runner and build tool. `bun build --compile` turns the CLI into one self-contained binary (about 40–50 MB compressed), which makes Homebrew, Docker and plain downloads trivial: no Node, no `node_modules`.

The npm library still runs on Node ≥ 22.13: the code only uses Node APIs that Bun implements (`node:http`, `node:sqlite`, `node:crypto`), and CI runs the CLI on both. The vault uses `node:sqlite`, which works in both runtimes and inside the compiled binary.

**Not rewriting in Go, Rust or Zig (for now).** Speed is not the bottleneck: the detection model dominates latency, token swapping is microseconds in any language. A rewrite costs days while the hackathon momentum fades, loses the drop-in TypeScript library, and GLiNER stays in Python regardless. If it takes off: Go is the practical pick for a proxy (small static binary); Rust if other languages need to embed the core; Zig's ecosystem is too thin today.

## 2026-12-10: Community project, separate from Acrio

Vieta is a community open-source project, not part of Acrio and not aimed at healthcare. Apache 2.0 for adoption.

## 2026-12-10: Trust model and the hosted version

- The whole value is that real data stays inside the user's trust boundary. Self-hosting is the product and is free.
- A hosted version (for people without their own compute, e.g. in E2B sandboxes behind a Vieta platform) is a possible paid convenience, like Supabase or Sentry. But it **makes the host a trusted party**: data passes through the platform and the sandbox provider, and open source code doesn't let users verify what runs on someone else's server. Market it honestly; never claim "we never see your data" for hosted.
- Possible paid extras later: deploy into the customer's own cloud (E2B can be self-hosted), audit logs, custom entity types, support.

## 2026-12-10: Name and logo (superseded by the rename above)

Keep **Blinder** (like blender, but blind). Logo: a plain red square/bar, like horse blinders or a redaction bar. Readable as a favicon, reads as "censored".

## 2026-12-10: Detection is pluggable; regex is the only built-in

Names need a model, and models need Python or a GPU-friendly server. So the core ships only regex detection (works everywhere, zero setup) and talks to models over HTTP: the GLiNER sidecar (CPU) or any OpenAI-compatible local LLM (Ollama, vLLM, LM Studio). Detectors run inside the trust boundary by definition: they see raw text.

## 2026-12-10: Over-redaction over leaks

Matching is on values, not offsets: case- and diacritic-insensitive, whole words, first names of known full names, user-defined aliases. Values already in the vault are replaced even when no detector flags them again. That means a different "Peter" also becomes `[[PERSON_1]]`. Accepted: for a privacy tool, a wrong token is cheaper than a leaked name.

---

# How it works

```
                 your trust boundary                                 ║  outside
                                                                     ║
 app / agent ──► Vieta ──────────────────────────────────────────► ║ ──► any model
      ▲            │  1. detectors find personal data                ║     (OpenAI, Grok,
      │            │     regex (built in) · GLiNER sidecar · local LLM║      Mistral, ...)
      │            │  2. vault gives each value a stable token        ║
      │            │     "Jana Nováková" → [[PERSON_1]]  (SQLite)     ║
      │            │  3. text goes out with tokens only ──────────────╫──►
      │            │                                                  ║
      │            │  4. answer comes back with tokens  ◄─────────────╫───
      └────────────┘  5. vault swaps tokens back to real values       ║
```

**Vault** (`src/vieta.ts`, `src/store/`). The only place a real value and its token are joined. `anonymize(text)` runs the detectors, gives each value a token (same type + same normalised value → same token, numbered per type in order of appearance), then replaces every whole-word occurrence: the value itself, its aliases, the single words of a multi-word name, and every value already in the vault. Longest match first, never overlapping an existing token. `deanonymize(text)` swaps tokens back (JSON-escaped for tool-call arguments). `check(text)` reports which known values appear, naming the token, never the value. Stores: memory or SQLite; the `VaultStore` interface is three methods, so Postgres/Redis are small additions.

**Detectors** (`src/detectors/`). Anything with `detect(text) → [{type, text}]`. Results from all detectors are merged. The LLM detector drops any value that isn't really in the text, so a hallucinated name can't create a token.

**Ways in:**
- **Proxy** (`src/proxy.ts`): `POST /v1/chat/completions`, OpenAI-compatible. Anonymises every message, text part and tool-call argument; adds a one-line system note to keep placeholders; forwards to `BLINDER_UPSTREAM_URL` with the caller's API key; de-anonymises the reply. Streaming holds back the tail of a chunk that could be half a token (`[[PER` … `SON_1]]`) until it completes.
- **HTTP API** (`src/server.ts`): anonymize, check, and (only with `BLINDER_REVEAL_KEY`) deanonymize and reveal.
- **MCP** (`src/mcp.ts`): `anonymize` and `check` tools; `deanonymize` only with `--allow-reveal`.
- **CLI** (`src/cli.ts`) and the **library** (`src/index.ts`).

**Where it came from.** The vault, the matching rules and the GLiNER post-processing are lifted from the Cursor hackathon repo (`cursor-hackaton-santa`: `apps/api/src/vault`, `services/perception/perception/entities.py`), with the Santa-specific parts (child/city types, Postgres advisory locks, Czech city lists) turned into configuration.
