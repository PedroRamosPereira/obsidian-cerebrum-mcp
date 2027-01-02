import { test } from "node:test";
import assert from "node:assert/strict";
import { okPath } from "../src/paths.ts";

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
