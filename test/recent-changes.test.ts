import { test } from "node:test";
import assert from "node:assert/strict";
import { TOOL_ANNOTATIONS } from "../src/annotations.ts";
import { okPath } from "../src/paths.ts";
import { formatRecentChanges, isMcpCommit, normalizeSince, summarizeChanges } from "../src/recent-changes.ts";

test("normalizeSince aceita AAAA-MM-DD e ISO 8601 e rejeita data inválida", () => {
  assert.equal(normalizeSince("2026-12-15"), "2026-12-15T00:00:00.000Z");
  assert.equal(normalizeSince("2026-12-15T12:30:00Z"), "2026-12-15T12:30:00.000Z");
  assert.equal(normalizeSince("nao-e-data"), null);
  assert.equal(normalizeSince(""), null);
});

test("isMcpCommit identifica prefixo mcp:", () => {
  assert.equal(isMcpCommit("mcp: edita projetos/a.md"), true);
  assert.equal(isMcpCommit("atualiza notas manualmente"), false);
});

test("summarizeChanges deduplica por nota mais recente, filtra pastas bloqueadas e aplica folder", () => {
  const commits = [
    {
      sha: "aaa",
      date: "2026-12-20T10:00:00Z",
      message: "mcp: acrescenta log\n\ndetalhe",
      files: [
        { filename: "projetos/cerebrum-mcp/log.md", status: "modified" },
        { filename: ".obsidian/workspace.md", status: "modified" },
        { filename: "projetos/cerebrum-mcp/img.png", status: "added" },
      ],
    },
    {
      sha: "bbb",
      date: "2026-12-19T08:00:00Z",
      message: "edição no Obsidian",
      files: [
        { filename: "projetos/cerebrum-mcp/log.md", status: "modified" },
        { filename: "notas/ideias.md", status: "added" },
      ],
    },
  ];

  const all = summarizeChanges(commits, { isAllowed: okPath });
  assert.deepEqual(all, [
    {
      path: "projetos/cerebrum-mcp/log.md",
      date: "2026-12-20T10:00:00Z",
      origin: "mcp",
      status: "modified",
      message: "mcp: acrescenta log",
    },
    {
      path: "notas/ideias.md",
      date: "2026-12-19T08:00:00Z",
      origin: "manual",
      status: "added",
      message: "edição no Obsidian",
    },
  ]);

  const onlyProjetos = summarizeChanges(commits, { folder: "projetos/cerebrum-mcp", isAllowed: okPath });
  assert.equal(onlyProjetos.length, 1);
  assert.equal(onlyProjetos[0].path, "projetos/cerebrum-mcp/log.md");
  assert.match(formatRecentChanges(onlyProjetos), /projetos\/cerebrum-mcp\/log\.md \| 2026-12-20T10:00:00Z \| mcp/);
  assert.equal(formatRecentChanges([]), "Nenhuma nota alterada no período.");
});

test("recent_changes é marcada como somente leitura", () => {
  assert.deepEqual(TOOL_ANNOTATIONS.recent_changes, TOOL_ANNOTATIONS.get_note);
});
