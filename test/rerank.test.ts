import { test } from "node:test";
import assert from "node:assert/strict";
import { applyRerank, buildRerankContexts, isRerankEnabled } from "../src/rerank.ts";

test("isRerankEnabled fica desligado por padrão e só liga com 'true'", () => {
  assert.equal(isRerankEnabled(undefined), false);
  assert.equal(isRerankEnabled("false"), false);
  assert.equal(isRerankEnabled("1"), false);
  assert.equal(isRerankEnabled("true"), true);
  assert.equal(isRerankEnabled(" TRUE "), true);
});

test("buildRerankContexts formata e limita o tamanho do contexto", () => {
  const ctx = buildRerankContexts([{ metadata: { path: "a.md", title: "T", text: "x".repeat(100) } }], 20);
  assert.equal(ctx.length, 1);
  assert.equal(ctx[0].text.length, 20);
  assert.ok(ctx[0].text.startsWith("a.md > T\n"));
});

test("applyRerank reordena por score, ignora índices inválidos e faz fallback quando vazio", () => {
  const matches = [
    { id: "v0", score: 0.9, metadata: { path: "a.md" } },
    { id: "v1", score: 0.7, metadata: { path: "b.md" } },
    { id: "v2", score: 0.5, metadata: { path: "c.md" } },
  ];
  const out = applyRerank(
    matches,
    {
      response: [
        { id: 2, score: 0.98 },
        { id: 99, score: 1.0 },
        { id: 0, score: 0.42 },
        { id: 2, score: 0.1 },
      ],
    },
    2,
  );
  assert.deepEqual(
    out.map((m) => ({ id: m.id, score: m.score })),
    [
      { id: "v2", score: 0.98 },
      { id: "v0", score: 0.42 },
    ],
  );

  const fallback = applyRerank(matches, { response: [] }, 2);
  assert.deepEqual(fallback.map((m) => m.id), ["v0", "v1"]);
});
