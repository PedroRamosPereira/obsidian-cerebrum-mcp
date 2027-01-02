import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { buildFtsQuery, buildFtsSearch, fuseRrf, isHybridEnabled, searchFts } from "../src/hybrid.ts";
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

test("fuseRrf prioriza itens presentes nas duas listas e fica entre 0 e 1", () => {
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
  assert.deepEqual(fused.map((x) => x.score.toFixed(3)), ["0.992", "0.500", "0.492"]);
  assert.equal(fuseRrf(vec, [vec[0]])[0].score, 1);
});

const semFts5 = !new DatabaseSync(":memory:").prepare("SELECT sqlite_compileoption_used('ENABLE_FTS5') AS ok").get()!.ok;

test("migração, exportação e busca funcionam juntas no SQLite", { skip: semFts5 && "este Node veio sem FTS5" }, () => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../migrations/0001_chunks_fts.sql", import.meta.url), "utf8"));
  const row = (id: string, text: string, extra = {}) => ({
    id,
    metadata: { path: `notas/${id}.md`, title: "T", folder: "notas", project: "-", tag: "-", tags: "-", text, ...extra },
  });
  const search = (q: string, filters = {}) => {
    const { sql, binds } = buildFtsSearch(q, filters, 20)!;
    return db.prepare(sql).all(...(binds as string[])).map((r) => r.id);
  };

  db.exec(buildFtsSql([
    row("a", "linha '1'; DROP TABLE chunks; -- O'Brien\nsegunda", { updated_at: 1_800_000_000 }),
    row("b", "configuração do índice", { tag: "x", tags: "x,y,z,mcp-server" }),
    row("c", "índice antigo", { folder: "estudos", tag: "mcp", tags: "mcp" }),
  ]));
  assert.deepEqual(search("o'brien"), ["a"]);
  assert.deepEqual(search("INDICE configuracao"), ["b", "c"]); // sem acento e sem diferenciar maiúsculas
  assert.deepEqual(search("indice", { folder: "estudos" }), ["c"]);
  assert.deepEqual(search("indice", { tag: "mcp-server" }), ["b"]); // quarta tag
  assert.deepEqual(search("indice", { tag: "mcp" }), ["c"]); // não casa com parte de outra tag
  assert.equal(db.prepare("SELECT updated_at FROM chunks WHERE id = 'a'").get()!.updated_at, 1_800_000_000);

  db.exec(buildFtsSql([row("d", "nova")], ["a", "b"]));
  assert.deepEqual(search("brien configuracao"), []);
  assert.deepEqual(search("nova"), ["d"]);
});

test("searchFts devolve lista vazia sem banco, sem termos ou com erro no D1", async () => {
  const quebrado = { prepare() { throw new Error("fora do ar"); } } as unknown as D1Database;
  const { error } = console;
  console.error = () => {};
  try {
    assert.deepEqual(await searchFts(undefined, "x", {}, 20), []);
    assert.deepEqual(await searchFts(quebrado, "!!!", {}, 20), []);
    assert.deepEqual(await searchFts(quebrado, "x", {}, 20), []);
  } finally {
    console.error = error;
  }
});
