import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { Vieta, SqliteStore } from "../src/index.js";

describe("SqliteStore", () => {
  const dir = mkdtempSync(join(tmpdir(), "vieta-"));
  after(() => rmSync(dir, { recursive: true, force: true }));

  it("keeps tokens stable across restarts and numbers types independently", async () => {
    const path = join(dir, "vault.db");
    const a = new Vieta({ store: new SqliteStore(path) });
    const first = await a.anonymize("Eva and Adam, eva@x.cz", [
      { text: "Eva", type: "PERSON" },
      { text: "Adam", type: "PERSON" },
      { text: "eva@x.cz", type: "EMAIL" },
    ]);
    assert.equal(first.text, "[[PERSON_1]] and [[PERSON_2]], [[EMAIL_1]]");
    await a.close();

    const b = new Vieta({ store: new SqliteStore(path) });
    const again = await b.anonymize("adam wrote", []);
    assert.equal(again.text, "[[PERSON_2]] wrote");
    assert.equal(await b.deanonymize("[[PERSON_1]] <[[EMAIL_1]]>"), "Eva <eva@x.cz>");
    const third = await b.anonymize("Petr too", [{ text: "Petr", type: "PERSON" }]);
    assert.equal(third.text, "[[PERSON_3]] too");
    await b.close();
  });

  it("gives two stores on one file the same token for the same value", async () => {
    const path = join(dir, "shared.db");
    const s1 = new SqliteStore(path);
    const s2 = new SqliteStore(path);
    const [t1, t2] = await Promise.all([s1.getOrCreate("PERSON", "ola", "Ola"), s2.getOrCreate("PERSON", "ola", "Ola")]);
    assert.equal(t1, t2);
    assert.equal(await s2.getOrCreate("PERSON", "ivo", "Ivo"), "[[PERSON_2]]");
    s1.close();
    s2.close();
  });
});
