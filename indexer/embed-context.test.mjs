import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFrontmatter } from "./frontmatter.mjs";
import { assignNoteContexts, buildEmbedText, chunkEmbedHash, formatFrontmatterContext, parseFrontmatterMode } from "./embed-context.mjs";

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

test("buildEmbedText mantém formato atual em off e embute frontmatter só no texto embedado em real", () => {
  const chunk = { path: "projetos/cerebrum-mcp/roadmap.md", title: "Busca", text: "Usar Vectorize." };
  const ctx = { aliases: ["Roadmap"], projeto: "Cerebrum MCP (cerebrum-mcp)", tags: ["nota-projeto", "cerebrum-mcp"] };

  assert.equal(
    buildEmbedText(chunk, ctx, "off"),
    "title: projetos/cerebrum-mcp/roadmap.md > Busca | text: Usar Vectorize.",
  );

  const real = buildEmbedText(chunk, ctx, "real");
  assert.equal(
    real,
    "title: projetos/cerebrum-mcp/roadmap.md > Busca | aliases: Roadmap | projeto: Cerebrum MCP (cerebrum-mcp) | tags: nota-projeto, cerebrum-mcp | text: Usar Vectorize.",
  );
  // o texto bruto do chunk não é mutado
  assert.equal(chunk.text, "Usar Vectorize.");
  // sem campos preenchidos, não acrescenta separador vazio
  assert.equal(
    buildEmbedText(chunk, { aliases: [], projeto: "", tags: [] }, "real"),
    "title: projetos/cerebrum-mcp/roadmap.md > Busca | text: Usar Vectorize.",
  );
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

test("chunkEmbedHash reflete mudanças no frontmatter e no modo mesmo com metadata.text igual", () => {
  const chunk = { path: "notas/x.md", title: "T", text: "Conteúdo igual" };
  const metadata = { path: chunk.path, title: chunk.title, folder: "notas", project: "-", tag: "t1", text: chunk.text };
  const ctxA = { aliases: ["Alfa"], projeto: "p1", tags: ["t1", "t2"] };
  const ctxB = { aliases: ["Beta"], projeto: "p2", tags: ["t1", "t3"] };

  const hOff = chunkEmbedHash(buildEmbedText(chunk, ctxA, "off"), metadata);
  const hRealA = chunkEmbedHash(buildEmbedText(chunk, ctxA, "real"), metadata);
  const hRealB = chunkEmbedHash(buildEmbedText(chunk, ctxB, "real"), metadata);

  assert.notEqual(hOff, hRealA);
  assert.notEqual(hRealA, hRealB);
  assert.equal(formatFrontmatterContext(ctxA), "aliases: Alfa | projeto: p1 | tags: t1, t2");
});
