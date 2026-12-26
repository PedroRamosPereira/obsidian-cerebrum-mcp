import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFtsQuery, fuseRrf, isHybridEnabled } from "../src/hybrid.ts";
import { buildFtsSql } from "../indexer/fts-export.mjs";

test("isHybridEnabled exige flag 'true' e binding DB presente", () => {
  assert.equal(isHybridEnabled(undefined, true), false);
  assert.equal(isHybridEnabled("false", true), false);
  assert.equal(isHybridEnabled("true", false), false);
  assert.equal(isHybridEnabled("true", true), true);
});

test("buildFtsQuery sanitiza pontuação e operadores FTS5 mantendo acentos e siglas", () => {
  assert.equal(buildFtsQuery('busca: "FTS5" NOT (RRF*) + ação!'), '"busca" OR "FTS5" OR "NOT" OR "RRF" OR "ação"');
  assert.equal(buildFtsQuery("!!! ---"), "");
});

test("fuseRrf prioriza itens presentes nas duas listas e soma 1/(k+rank)", () => {
  const vec = [
    { id: "a", score: 0.9, metadata: { path: "a.md" } },
    { id: "b", score: 0.8, metadata: { path: "b.md" } },
  ];
  const fts = [
    { id: "b", score: 0, metadata: { path: "b.md" } },
    { id: "c", score: 0, metadata: { path: "c.md" } },
  ];
  const fused = fuseRrf(vec, fts, { k: 60, topK: 3 });
  assert.deepEqual(
    fused.map((x) => x.id),
    ["b", "a", "c"],
  );
  assert.equal(fused[0].score, 1 / 62 + 1 / 61);
  assert.equal(fused[1].score, 1 / 61);
  assert.equal(fused[2].score, 1 / 62);
});

test("buildFtsSql escapa aspas simples e gera SQL válido", () => {
  const sql = buildFtsSql([
    {
      id: "id1",
      metadata: { path: "notas/a.md", title: "O'Brien", folder: "notas", project: "-", tag: "t", text: "linha '1'" },
    },
  ]);
  assert.match(sql, /^DELETE FROM chunks;/);
  assert.match(sql, /'O''Brien'/);
  assert.match(sql, /'linha ''1'''/);
});
