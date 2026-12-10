import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Vieta, RealValueError, type Entity } from "../src/index.js";

/** Ported from the Cursor hackathon vault tests: a child's letter to Santa, as GLiNER reported it. */
const LETTER =
  "Dear Santa My name is Peter Theil I am 7years old I was nice this year (I did talk about anti-christ a little) Please can I get Robotic toy army? I live on the west st. NY Love, Peter";
const LETTER_ENTITIES: Entity[] = [
  { text: "Peter Theil", type: "PERSON", start: 22, end: 33 },
  { text: "west st.", type: "ADDRESS", start: 160, end: 168 },
  { text: "NY", type: "LOCATION", start: 169, end: 171 },
  { text: "Peter", type: "PERSON", start: 178, end: 183 },
];

const CZECH =
  "Dear Santa, my name is Tomáš and I am 7. I live at Vánoční 24, Brno. This year I shared my Lego with my sister Anička. Please can I have a red bike? Love, Tomáš";
const CZECH_ENTITIES: Entity[] = [
  { text: "Tomáš", type: "PERSON" },
  { text: "Vánoční 24", type: "ADDRESS" },
  { text: "Brno", type: "LOCATION" },
  { text: "Anička", type: "PERSON" },
];

const santa = () =>
  new Vieta({
    allowlist: ["Santa", "Santa Claus"],
    aliases: { LOCATION: { NY: "New York", NYC: "New York", Brně: "Brno", Brna: "Brno" } },
  });

describe("anonymize", () => {
  it("tokenises names, name parts, addresses and aliased cities", async () => {
    const b = santa();
    const res = await b.anonymize(LETTER, LETTER_ENTITIES);
    assert.equal(
      res.text,
      "Dear Santa My name is [[PERSON_1]] I am 7years old I was nice this year (I did talk about anti-christ a little) Please can I get Robotic toy army? I live on the [[ADDRESS_1]] [[LOCATION_1]] Love, [[PERSON_1]]",
    );
    assert.deepEqual(res.tokens, ["[[PERSON_1]]", "[[ADDRESS_1]]", "[[LOCATION_1]]"]);
    assert.deepEqual(res.counts, { PERSON: 1, ADDRESS: 1, LOCATION: 1 });
    // "Peter" got the full name's token and no vault entry of its own; NY is stored as New York.
    const entries = await b.store.entries();
    assert.deepEqual(
      entries.map((e) => [e.token, e.value]),
      [
        ["[[ADDRESS_1]]", "west st."],
        ["[[LOCATION_1]]", "New York"],
        ["[[PERSON_1]]", "Peter Theil"],
      ],
    );
  });

  it("matches without case or diacritics and is deterministic across calls", async () => {
    const b = santa();
    const first = await b.anonymize(CZECH, CZECH_ENTITIES);
    assert.equal(
      first.text,
      "Dear Santa, my name is [[PERSON_1]] and I am 7. I live at [[ADDRESS_1]], [[LOCATION_1]]. This year I shared my Lego with my sister [[PERSON_2]]. Please can I have a red bike? Love, [[PERSON_1]]",
    );
    const again = await b.anonymize("TOMAS wrote from Brně again", [
      { text: "TOMAS", type: "PERSON" },
      { text: "Brně", type: "LOCATION" },
    ]);
    assert.equal(again.text, "[[PERSON_1]] wrote from [[LOCATION_1]] again");
  });

  it("catches known values the detector missed this time", async () => {
    const b = santa();
    await b.anonymize(LETTER, LETTER_ENTITIES);
    const res = await b.anonymize("Peter from NYC says hi", []);
    assert.equal(res.text, "[[PERSON_1]] from [[LOCATION_1]] says hi");
  });

  it("can be told not to match known values", async () => {
    const b = new Vieta({ matchKnownValues: false });
    await b.anonymize("Anna Novak", [{ text: "Anna Novak", type: "PERSON" }]);
    assert.equal((await b.anonymize("Anna Novak", [])).text, "Anna Novak");
  });

  it("never tokenises allowlisted values", async () => {
    const b = santa();
    const res = await b.anonymize("Dear Santa, love Ema", [
      { text: "Santa", type: "PERSON" },
      { text: "Ema", type: "PERSON" },
    ]);
    assert.equal(res.text, "Dear Santa, love [[PERSON_1]]");
  });

  it("leaves tokens already in the text alone", async () => {
    const b = new Vieta();
    await b.anonymize("Person", [{ text: "Person", type: "PERSON" }]);
    const res = await b.anonymize("[[PERSON_1]] met Person", []);
    assert.equal(res.text, "[[PERSON_1]] met [[PERSON_1]]");
    // A detector reporting a token as a value is ignored.
    const again = await b.anonymize("[[PERSON_1]]", [{ text: "[[PERSON_1]]", type: "PERSON" }]);
    assert.equal(again.text, "[[PERSON_1]]");
  });

  it("does not match inside longer words", async () => {
    const b = new Vieta();
    const res = await b.anonymize("Peter met Peterson", [{ text: "Peter", type: "PERSON" }]);
    assert.equal(res.text, "[[PERSON_1]] met Peterson");
  });

  it("runs its detectors when no entities are passed", async () => {
    const b = new Vieta({
      detectors: [{ name: "stub", detect: async () => [{ type: "PERSON", text: "Jana" }] }],
    });
    assert.equal((await b.anonymize("Hi Jana")).text, "Hi [[PERSON_1]]");
  });

  it("rejects invalid entity types", async () => {
    const b = new Vieta();
    await assert.rejects(b.anonymize("x y", [{ text: "x", type: "bad type" }]), TypeError);
  });
});

describe("reveal and deanonymize", () => {
  it("puts real values back and leaves unknown tokens", async () => {
    const b = santa();
    await b.anonymize(LETTER, LETTER_ENTITIES);
    assert.equal(
      await b.deanonymize("Deliver to [[PERSON_1]] in [[LOCATION_1]] and [[PERSON_9]]"),
      "Deliver to Peter Theil in New York and [[PERSON_9]]",
    );
    assert.deepEqual(await b.reveal(["[[PERSON_1]]", "[[PERSON_9]]"]), {
      "[[PERSON_1]]": "Peter Theil",
      "[[PERSON_9]]": null,
    });
  });

  it("escapes values for JSON strings", async () => {
    const b = new Vieta();
    await b.anonymize('Jan "the Bear" Novak', [{ text: 'Jan "the Bear" Novak', type: "PERSON" }]);
    const args = await b.deanonymize('{"to":"[[PERSON_1]]"}', { escape: "json" });
    assert.deepEqual(JSON.parse(args), { to: 'Jan "the Bear" Novak' });
  });
});

describe("check", () => {
  it("finds real values, name parts and aliases, naming only the token", async () => {
    const b = santa();
    await b.anonymize(LETTER, LETTER_ENTITIES);
    for (const text of ["peter theil", "Love, Peter", "THEIL", "a sled for NYC"]) {
      const res = await b.check(text);
      assert.equal(res.clean, false, text);
    }
    assert.deepEqual(await b.check("Dear [[PERSON_1]], Peterson's gift"), { clean: true, leaks: [] });
    await assert.rejects(b.assertClean("Ho ho, Peter"), (err: unknown) => {
      assert.ok(err instanceof RealValueError);
      assert.equal(err.message, "text contains real values ([[PERSON_1]])");
      return true;
    });
  });
});
