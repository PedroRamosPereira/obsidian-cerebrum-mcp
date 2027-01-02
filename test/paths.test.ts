import { test } from "node:test";
import assert from "node:assert/strict";
import { okPath, okReadPath, parseAllowedFolders } from "../src/paths.ts";

test("permite notas .md comuns, com espaço e acento", () => {
  assert.equal(okPath("projetos/choose-mcp/choose-mcp.md"), true);
  assert.equal(okPath("nota com espaço/acento.md"), true);
});

test("rejeita caminho que não é nota", () => {
  assert.equal(okPath(".env"), false);
  assert.equal(okPath(".git/config"), false);
  assert.equal(okPath("README"), false);
  assert.equal(okPath("/etc/passwd"), false);
});

test("rejeita pastas de ferramenta e travessia de caminho", () => {
  assert.equal(okPath(".obsidian/note.md"), false);
  assert.equal(okPath(".claude/settings.local.json.md"), false);
  assert.equal(okPath(".github/workflows/ci.md"), false);
  assert.equal(okPath("projetos/x/.claude/commands/y.md"), false);
  assert.equal(okPath("notas/.Obsidian/z.md"), false);
  assert.equal(okPath("projetos/x.claude/y.md"), true);
  assert.equal(okPath("projetos/../secreto.md"), false);
  assert.equal(okPath("projetos//nota.md"), false);
  assert.equal(okPath(".obsidian\\app.md"), false);
  assert.equal(okPath(".claude\\settings.md"), false);
  assert.equal(okPath("projetos\\..\\secreto.md"), false);
  assert.equal(okPath("..\\fora.md"), false);
});

test("parseAllowedFolders normaliza pastas e trata vazio ou curinga", () => {
  assert.deepEqual(parseAllowedFolders("projetos, /estudos/, notas/"), ["projetos", "estudos", "notas"]);
  assert.equal(parseAllowedFolders(""), null);
  assert.equal(parseAllowedFolders(undefined), null);
  assert.equal(parseAllowedFolders("*"), null);
});

test("okReadPath restringe get_note às pastas permitidas e mantém travas de segurança", () => {
  const allowed = parseAllowedFolders("projetos,estudos,notas");
  assert.equal(okReadPath("projetos/cerebrum-mcp/roadmap.md", allowed), true);
  assert.equal(okReadPath("estudos/ia.md", allowed), true);
  assert.equal(okReadPath("notas/config-agentes.md", allowed), true);

  assert.equal(okReadPath("linkedin/post.md", allowed), false);
  assert.equal(okReadPath("README.md", allowed), false);
  assert.equal(okReadPath("projetos-privado/segredo.md", allowed), false);
  assert.equal(okReadPath("projetos/../linkedin/post.md", allowed), false);
  assert.equal(okReadPath(".obsidian/app.md", allowed), false);

  assert.equal(okReadPath("linkedin/post.md", null), true);
  assert.equal(okReadPath(".obsidian/app.md", null), false);
});
