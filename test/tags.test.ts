import { test } from "node:test";
import assert from "node:assert/strict";
import { hasTag, mergeTagMatches, parseTagSlots } from "../src/tags.ts";

test("hasTag encontra primeira tag, tags secundárias e lista CSV completa", () => {
  const meta = { tag: "nota-projeto", tag2: "cerebrum-mcp", tag3: "mcp", tags: "nota-projeto,cerebrum-mcp,mcp,extra" };
  assert.equal(hasTag(meta, "nota-projeto"), true);
  assert.equal(hasTag(meta, "cerebrum-mcp"), true);
  assert.equal(hasTag(meta, "extra"), true);
  assert.equal(hasTag(meta, "outra"), false);
  assert.equal(hasTag({ tag: "legado" }, "legado"), true);
  assert.equal(hasTag({ tag: "-", tags: "-" }, "-"), false);
});

test("parseTagSlots normaliza lista de slots indexados", () => {
  assert.deepEqual(parseTagSlots("tag, tag2, tag3"), ["tag", "tag2", "tag3"]);
  assert.equal(parseTagSlots(""), null);
  assert.equal(parseTagSlots(undefined), null);
});

test("mergeTagMatches deduplica por id mantendo maior score e respeita topK", () => {
  const out = mergeTagMatches(
    [
      [
        { id: "a", score: 0.7 },
        { id: "b", score: 0.9 },
      ],
      [
        { id: "a", score: 0.95 },
        { id: "c", score: 0.8 },
      ],
    ],
    2,
  );
  assert.deepEqual(out, [
    { id: "a", score: 0.95 },
    { id: "b", score: 0.9 },
  ]);
});
