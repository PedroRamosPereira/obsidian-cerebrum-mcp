// uso: node --test indexer/
import { test } from "node:test";
import assert from "node:assert/strict";
import { parse, tagMetadata } from "./frontmatter.mjs";

test("tags em linha: tags: [a, b]", () => {
  assert.deepEqual(parse("---\ntags: [projeto, choose-mcp]\n---\n# T\n").tags, ["projeto", "choose-mcp"]);
});

test("tags em lista de bloco (formato dos templates do Obsidian)", () => {
  const md = "---\naliases:\n  - Choose MCP\ntags:\n  - projeto\n  - choose-mcp\ncreated: 08-12-2026\n---\n# T\n";
  assert.deepEqual(parse(md).tags, ["projeto", "choose-mcp"]);
});

test("lista de bloco ignora itens de outros campos", () => {
  const md = "---\ntags:\n  - nota-projeto\nprojeto:\n  - \"[[x]]\"\n---\n# T\n";
  assert.deepEqual(parse(md).tags, ["nota-projeto"]);
});

test("tags com aspas e lista de bloco sem indentação", () => {
  assert.deepEqual(parse('---\ntags:\n- "a"\n- \'b\'\n---\nx').tags, ["a", "b"]);
});

test("ignora comentários YAML em itens de tags e preserva # em aspas ou colado", () => {
  const md = "---\ntags:\n  - projeto # principal\n  - \"a # b\" # ok\n  - 'c' # \"nota\"\n  - foo#bar\n  - # vazio\n---\n# T\n";
  assert.deepEqual(parse(md).tags, ["projeto", "a # b", "c", "foo#bar"]);
});

test("sem tags ou sem frontmatter devolve lista vazia e corpo intacto", () => {
  assert.deepEqual(parse("---\nfoo: 1\n---\ncorpo").tags, []);
  assert.deepEqual(parse("sem frontmatter"), { body: "sem frontmatter", tags: [] });
});

test("corpo sai sem o frontmatter", () => {
  assert.equal(parse("---\ntags:\n  - a\n---\n# T\n").body, "# T\n");
});

test("frontmatter vazio não engole o corpo até a próxima linha ---", () => {
  assert.deepEqual(parse("---\n---\n# T\n\n---\nfim\n"), { body: "# T\n\n---\nfim\n", tags: [] });
});

test("fechamento --- ignora linhas que apenas começam com --- e espaços à direita", () => {
  assert.deepEqual(parse("---\nnote: ok\n----\ntags: [projeto]\n---\n# T\n"), { body: "# T\n", tags: ["projeto"] });
  assert.deepEqual(parse("---\nnote: ok\n---texto\ntags: [projeto]\n---\n# T\n"), { body: "# T\n", tags: ["projeto"] });
  assert.deepEqual(parse("---\ntags: [projeto]\n---   \n# T\n"), { body: "# T\n", tags: ["projeto"] });
  assert.deepEqual(parse("---\ntags: [a]\n---"), { body: "", tags: ["a"] });
});

test("remove BOM UTF-8 antes de ler o frontmatter", () => {
  assert.deepEqual(parse("\uFEFF---\ntags: [projeto]\n---\n# Titulo\n"), { body: "# Titulo\n", tags: ["projeto"] });
  assert.deepEqual(parse("\uFEFFsem frontmatter"), { body: "sem frontmatter", tags: [] });
});

test("tagMetadata guarda todas as tags sem duplicatas e preenche tag, tag2 e tag3", () => {
  assert.deepEqual(tagMetadata(["nota-projeto", "cerebrum-mcp", "mcp", "extra", "mcp"]), {
    tag: "nota-projeto",
    tag2: "cerebrum-mcp",
    tag3: "mcp",
    tags: "nota-projeto,cerebrum-mcp,mcp,extra",
  });
  assert.deepEqual(tagMetadata([]), { tag: "-", tag2: "-", tag3: "-", tags: "-" });
});
