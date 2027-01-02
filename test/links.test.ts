import { test } from "node:test";
import assert from "node:assert/strict";
import { TOOL_ANNOTATIONS } from "../src/annotations.ts";
import { extractWikilinks, findBacklinks, formatLinksResult, prioritizeCandidates, resolveWikilink } from "../src/links.ts";

test("extractWikilinks extrai aliases, cabeçalhos e frontmatter e ignora código e embeds", () => {
  const md = [
    "---",
    'projeto: "[[cerebrum-mcp|Cerebrum MCP]]"',
    "---",
    "Ver [[roadmap|Roadmap]], [[log#2026]] e [[#mesma-nota]].",
    "Embed ![[imagem.png]] não entra.",
    "Inline `[[codigo-inline]]` não entra.",
    "```md",
    "[[dentro-de-bloco]]",
    "```",
    "Repetido: [[roadmap]].",
  ].join("\n");
  assert.deepEqual(extractWikilinks(md), ["cerebrum-mcp", "roadmap", "log"]);
});

test("resolveWikilink resolve por caminho exato, mesma pasta e basename", () => {
  const all = [
    "projetos/cerebrum-mcp/cerebrum-mcp.md",
    "projetos/cerebrum-mcp/roadmap.md",
    "projetos/choose-mcp/roadmap.md",
    "notas/geral.md",
  ];
  assert.equal(resolveWikilink("roadmap", all, "projetos/cerebrum-mcp/cerebrum-mcp.md"), "projetos/cerebrum-mcp/roadmap.md");
  assert.equal(resolveWikilink("projetos/choose-mcp/roadmap", all, "notas/geral.md"), "projetos/choose-mcp/roadmap.md");
  assert.equal(resolveWikilink("geral", all, "projetos/cerebrum-mcp/cerebrum-mcp.md"), "notas/geral.md");
  assert.equal(resolveWikilink("inexistente", all, "notas/geral.md"), null);
});

test("findBacklinks identifica notas que citam o alvo e ignora a própria nota", () => {
  const all = [
    "projetos/cerebrum-mcp/cerebrum-mcp.md",
    "projetos/cerebrum-mcp/roadmap.md",
    "projetos/cerebrum-mcp/log.md",
    "notas/outra.md",
  ];
  const notes = [
    { path: "projetos/cerebrum-mcp/cerebrum-mcp.md", body: "Ver [[roadmap]]" },
    { path: "projetos/cerebrum-mcp/roadmap.md", body: 'projeto: "[[cerebrum-mcp|Cerebrum]]"' },
    { path: "projetos/cerebrum-mcp/log.md", body: "Relacionado a [[cerebrum-mcp]]." },
    { path: "notas/outra.md", body: "Sem link para o projeto." },
  ];
  assert.deepEqual(findBacklinks("projetos/cerebrum-mcp/cerebrum-mcp.md", notes, all), [
    "projetos/cerebrum-mcp/log.md",
    "projetos/cerebrum-mcp/roadmap.md",
  ]);
});

test("prioritizeCandidates prioriza mesma pasta e sinaliza truncamento", () => {
  const all = ["projetos/a/a.md", "projetos/a/b.md", "projetos/b/c.md", "notas/d.md"];
  const res = prioritizeCandidates("projetos/a/a.md", all, undefined, 2);
  assert.deepEqual(res.candidates, ["projetos/a/b.md", "projetos/b/c.md"]);
  assert.equal(res.truncated, true);
  assert.equal(res.total, 3);
  const formatted = formatLinksResult({
    path: "projetos/a/a.md",
    outgoing: [{ target: "b", resolved: "projetos/a/b.md" }],
    backlinks: ["projetos/a/b.md"],
    scanned: 2,
    total: 3,
    truncated: true,
  });
  assert.match(formatted, /varredura de backlinks limitada a 2 de 3/);
});

test("get_links é marcada como somente leitura", () => {
  assert.deepEqual(TOOL_ANNOTATIONS.get_links, TOOL_ANNOTATIONS.get_note);
});
