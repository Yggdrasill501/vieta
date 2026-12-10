// npx tsx examples/library.ts
import { Vieta, RegexDetector, SqliteStore } from "../src/index.js";

const vieta = new Vieta({
  store: new SqliteStore(":memory:"),
  detectors: [new RegexDetector()],
  // Add a model detector for names and addresses, for example a local Ollama:
  // new LlmDetector({ baseURL: "http://localhost:11434/v1", model: "qwen2.5:7b" })
});

const { text } = await vieta.anonymize(
  "Hi, reach me at jana.novakova@seznam.cz or +420 603 123 456. My IBAN is CZ65 0800 0000 1920 0014 5399.",
);
console.log("model sees:  ", text);

// ...send `text` to any model; it answers in tokens...
const answer = "Done. I sent the refund to [[IBAN_1]] and a confirmation to [[EMAIL_1]].";

console.log("you see:     ", await vieta.deanonymize(answer));
console.log("leak check:  ", await vieta.check("Confirmation sent to jana.novakova@seznam.cz"));
