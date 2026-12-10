import type { Detector, Entity } from "../types.js";

export interface HttpDetectorOptions {
  /** Base URL of a detector service, such as the bundled GLiNER sidecar: http://localhost:8001 */
  url: string;
  /** Entity types to ask for. The service maps them to its own labels. */
  types?: string[];
  timeoutMs?: number;
  headers?: Record<string, string>;
  name?: string;
}

/**
 * Calls a detector service over HTTP: POST {url}/detect {"text", "types"} -> {"entities": [...]}.
 * The bundled GLiNER sidecar (detector-gliner/) speaks this; so can your own service.
 */
export class HttpDetector implements Detector {
  readonly name: string;
  private opts: HttpDetectorOptions;

  constructor(opts: HttpDetectorOptions) {
    this.opts = opts;
    this.name = opts.name ?? "http";
  }

  async detect(text: string): Promise<Entity[]> {
    const res = await fetch(new URL("/detect", this.opts.url), {
      method: "POST",
      headers: { "content-type": "application/json", ...this.opts.headers },
      body: JSON.stringify({ text, types: this.opts.types }),
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 30_000),
    });
    if (!res.ok) {
      throw new Error(`${this.name} detector returned HTTP ${res.status}`);
    }
    const body = (await res.json()) as { entities?: Entity[] };
    return (body.entities ?? [])
      .filter((e) => typeof e?.text === "string" && typeof e?.type === "string")
      .map((e) => ({ ...e, source: this.name }));
  }
}
