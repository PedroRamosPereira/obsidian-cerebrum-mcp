import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFrontmatter } from "./frontmatter.mjs";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assignNoteContexts, formatFrontmatterContext, parseFrontmatterMode } from "./embed-context.mjs";
import { chunkId, embedText, readChunks, toRow } from "./lib.mjs";

test("parseFrontmatter extrai aliases, projeto (wikilink) e todas as tags", () => {
  const md = [
    "---",
    "aliases:",
    "  - Cerebrum",
    "  - Cofre Semântico",
    "tags:",
    "  - nota-projeto",
    "  - cerebrum-mcp",
    'projeto: "[[cerebrum-mcp|Cerebrum MCP]]"',
    "---",
    "# Título",
    "Corpo da nota.",
  ].join("\n");

  const parsed = parseFrontmatter(md);
  assert.deepEqual(parsed.aliases, ["Cerebrum", "Cofre Semântico"]);
  assert.deepEqual(parsed.tags, ["nota-projeto", "cerebrum-mcp"]);
  assert.equal(parsed.projeto, "Cerebrum MCP (cerebrum-mcp)");
  assert.equal(parsed.body, "# Título\nCorpo da nota.");
});

test("parseFrontmatter aceita formatos inline, escalar e wikilink sem alias", () => {
  const md = "---\naliases: [A, B]\nprojeto: [[choose-mcp]]\ntags: [t1, t2, t1]\n---\nOi";
  const parsed = parseFrontmatter(md);
  assert.deepEqual(parsed.aliases, ["A", "B"]);
  assert.equal(parsed.projeto, "choose-mcp");
  assert.deepEqual(parsed.tags, ["t1", "t2"]);
});

test("parseFrontmatterMode é desligado por padrão e valida valores", () => {
  assert.equal(parseFrontmatterMode(undefined), "off");
  assert.equal(parseFrontmatterMode(""), "off");
  assert.equal(parseFrontmatterMode("off"), "off");
  assert.equal(parseFrontmatterMode("false"), "off");
  assert.equal(parseFrontmatterMode("real"), "real");
  assert.equal(parseFrontmatterMode("true"), "real");
  assert.equal(parseFrontmatterMode("placebo"), "placebo");
  assert.throws(() => parseFrontmatterMode("invalido"), /EMBED_FRONTMATTER_MODE inválido/);
});

test("assignNoteContexts em modo placebo embaralha deterministicamente sem ponto fixo", () => {
  const notes = [
    { path: "a.md", context: { aliases: ["A"], projeto: "pA", tags: ["tA"] } },
    { path: "b.md", context: { aliases: ["B"], projeto: "pB", tags: ["tB"] } },
    { path: "c.md", context: { aliases: ["C"], projeto: "pC", tags: ["tC"] } },
    { path: "d.md", context: { aliases: ["D"], projeto: "pD", tags: ["tD"] } },
  ];

  const m1 = assignNoteContexts(notes, "placebo", "seed-1");
  const m2 = assignNoteContexts([...notes].reverse(), "placebo", "seed-1");
  assert.deepEqual([...m1.entries()], [...m2.entries()]);

  // nenhuma nota recebe o próprio contexto
  for (const note of notes) {
    assert.notDeepEqual(m1.get(note.path), note.context);
  }

  // o conjunto de contextos atribuídos é exatamente o mesmo do modo real (mesma distribuição)
  const assignedProjetos = [...m1.values()].map((c) => c.projeto).sort();
  assert.deepEqual(assignedProjetos, ["pA", "pB", "pC", "pD"]);
});

test("parseFrontmatter aceita BOM, comentário e frontmatter vazio", () => {
  const parsed = parseFrontmatter("\uFEFF---\naliases: [A, B] # nomes\nprojeto: x # atual\n---\nOi");
  assert.deepEqual([parsed.aliases, parsed.projeto, parsed.body], [["A", "B"], "x", "Oi"]);
  assert.deepEqual(parseFrontmatter("---\n---\nprojeto: x\n---\n").projeto, "");
});

test("formatFrontmatterContext junta só os campos preenchidos", () => {
  assert.equal(formatFrontmatterContext({ aliases: ["A"], projeto: "p", tags: ["t", "t"] }), "aliases: A | projeto: p | tags: t");
  assert.equal(formatFrontmatterContext({ aliases: [], projeto: "", tags: [] }), "");
});

test("o contexto entra no texto do embedding e no ID, mas não no trecho devolvido; em off nada muda", () => {
  const dir = mkdtempSync(join(tmpdir(), "contexto-"));
  mkdirSync(join(dir, "notas"));
  for (const n of ["a", "b"]) writeFileSync(join(dir, `notas/${n}.md`), `---\naliases: [Alias ${n}]\ntags: [t, t]\n---\ncorpo`);
  const read = (opts) => readChunks(dir, ["notas"], opts).sort((x, y) => x.path.localeCompare(y.path))[0];
  const off = read(), real = read({ mode: "real" }), placebo = read({ mode: "placebo", seed: "42" });

  assert.deepEqual(off, read({ mode: "off" }));
  assert.equal("context" in off, false);
  assert.deepEqual(off.tags, ["t", "t"]); // as tags que entram no ID continuam como parse() as lê
  assert.equal(embedText(off), "title: notas/a.md > none | text: corpo");
  assert.equal(embedText(real), "title: notas/a.md > none | aliases: Alias a | tags: t | text: corpo");
  assert.equal(embedText(placebo), "title: notas/a.md > none | aliases: Alias b | tags: t | text: corpo");
  assert.equal(new Set([off, real, placebo].map((c) => chunkId("m", c))).size, 3);
  assert.deepEqual(toRow("id", real, []), toRow("id", off, []));
});
