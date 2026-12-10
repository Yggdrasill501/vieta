# Models that work with Vieta

Vieta needs a **detector** to find personal data, and any model at all on the other side to do the work. This page is about detectors. They see raw text, so they must run inside your trust boundary: your laptop, your server, your cloud account.

> **Status, honestly:** the regex detector and `urchade/gliner_multi_pii-v1` were used in the original hackathon demo. Everything else below speaks the interface Vieta expects but **has not been benchmarked yet**. A public benchmark (what each model catches and misses, per language) is the next milestone. Results and PRs welcome.

## Pick by what you have

| You have                    | Use                                    | Catches                                              |
| --------------------------- | -------------------------------------- | ---------------------------------------------------- |
| Nothing but Node            | `regex` (built in)                     | Emails, phones, IBANs, card numbers, IPs, your own patterns. **Not names.** |
| Any CPU, no GPU             | `regex,gliner`                         | + names, places, addresses, IDs, dates of birth      |
| A machine that runs Ollama  | `regex,llm` or `regex,gliner,llm`      | + messy, implicit and multilingual cases a small NER model misses |

Running more than one detector is fine: their results are merged, and the vault catches any value it has seen before even when no detector flags it again.

## GLiNER models (`VIETA_DETECTORS=gliner`)

Small NER models that take entity labels at run time. Run them with the sidecar in `detector-gliner/` (set `VIETA_GLINER_MODEL`).

| Model                                   | Size   | Languages      | Status                         |
| --------------------------------------- | ------ | -------------- | ------------------------------ |
| `urchade/gliner_multi_pii-v1`           | ~300M  | Multilingual   | Default. Used in the demo.     |
| `urchade/gliner_multi-v2.1`             | ~300M  | Multilingual   | General NER, not PII-tuned. Untested. |
| `gretelai/gretel-gliner-bi-large-v1.0`  | Large  | English        | PII-tuned. Untested.           |

## Local LLMs (`VIETA_DETECTORS=llm`)

Any OpenAI-compatible server works: [Ollama](https://ollama.com), vLLM, LM Studio, llama.cpp `server`. Vieta asks for JSON, then checks that each value really appears in the text, so a made-up name is dropped instead of tokenised.

| Model (Ollama tag)  | Size | Notes                                         | Status    |
| ------------------- | ---- | --------------------------------------------- | --------- |
| `qwen2.5:7b`        | 7B   | Good JSON, strong multilingual                | Untested  |
| `qwen2.5:14b`       | 14B  | Same family, more careful                     | Untested  |
| `llama3.1:8b`       | 8B   | Solid English                                 | Untested  |
| `mistral-nemo`      | 12B  | European languages                            | Untested  |
| `gemma2:9b`         | 9B   | Good instruction following                    | Untested  |

```sh
ollama pull qwen2.5:7b
VIETA_DETECTORS=regex,llm VIETA_LLM_MODEL=qwen2.5:7b vieta serve
```

If your server rejects `response_format`, set `VIETA_LLM_JSON_MODE=0`.

## Bring your own

A detector is anything with `detect(text) -> Entity[]`. In TypeScript, implement the `Detector` interface. Over HTTP, serve `POST /detect` with `{"text", "types"}` in and `{"entities": [{"type", "text", "start"?, "end"?}]}` out, and point `VIETA_GLINER_URL` at it.
