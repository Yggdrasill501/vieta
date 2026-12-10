# Vieta: working on this repo

Open-source anonymiser for AI agents: swaps personal data for stable tokens ([[PERSON_1]]) before a model sees it and puts it back afterwards. Community project, Apache 2.0, not part of Acrio.

Read first: `docs/decisions.md` (why things are the way they are, distribution plan, architecture). `AGENTS.md` is for agents *installing* Vieta into other projects, not for working on this repo.

## Commands

- `bun install`
- `bun test`: the whole suite, no network. `bun run test:node` runs it on Node too; the npm library must keep working there.
- `bun run typecheck`
- `bun run compile`: single binary at `dist/bin/vieta`; `bun run compile:all` builds every release platform.
- `cd detector-gliner && python -m pytest && ruff check .`: GLiNER sidecar (stub model, no torch needed).

## Layout

- `src/vieta.ts`: the vault (anonymize, deanonymize, reveal, check). The only place real values and tokens are joined.
- `src/store/`: `VaultStore` implementations (memory, SQLite via `node:sqlite`, which works in Bun and Node).
- `src/detectors/`: regex (built in), HTTP (GLiNER sidecar), LLM (any OpenAI-compatible local server).
- `src/proxy.ts` + `src/server.ts`: OpenAI-compatible proxy (streaming-safe) and HTTP API.
- `src/mcp.ts`: MCP server. No reveal tool unless `--allow-reveal`.
- `detector-gliner/`: Python FastAPI sidecar.

## Rules

- Never log, echo or put in error messages any text that passes through Vieta; errors name tokens, never values.
- Over-redaction beats leaks: when in doubt, tokenise.
- Use only Node APIs that Bun also implements, so the npm library runs on both.
- Record any product or architecture decision as a dated entry in `docs/decisions.md`.

## Next up (from the 2026-12-10 discussion)

- MCP gateway: wrap real tools (CRM, Gmail) so the agent calls them with tokens and the gateway fills in real values inside the trust boundary, with an allowlist of which tools may receive which value types.
- Relation map between tokens (EMAIL_3 belongs to PERSON_1), configurable; keyed HMAC for cross-session stable tokens, never a plain hash.
- Public detector benchmark; Postgres/Redis stores; first tagged release (binaries, ghcr.io image, npm `vieta`, Homebrew tap).
