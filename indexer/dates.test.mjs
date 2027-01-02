import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isFullGitHistory, noteUpdatedAt, parseFrontmatterDate } from "./dates.mjs";
import { chunkId, readChunks, toRow } from "./lib.mjs";

const sec = (iso) => Date.parse(iso) / 1000;
const vault = () => {
  const dir = mkdtempSync(join(tmpdir(), "datas-"));
  mkdirSync(join(dir, "notas"));
  return dir;
};

test("parseFrontmatterDate aceita BOM e frontmatter vazio, e ignora data inválida", () => {
  assert.equal(parseFrontmatterDate("\uFEFF---\nupdated: 20-12-2026\n---\nx"), sec("2026-12-20T00:00:00Z"));
  assert.equal(parseFrontmatterDate("---\n---\nupdated: 20-12-2026\n---\n"), null);
  assert.equal(parseFrontmatterDate("---\nupdated: ontem\n---\nx"), null);
});

test("noteUpdatedAt usa o último commit, também em nome com colchetes, e sem histórico cai para o frontmatter", () => {
  const dir = vault();
  const git = (date, ...args) =>
    execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], {
      stdio: "ignore",
      env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    });
  git("2026-01-01T00:00:00Z", "init");
  for (const [nota, dia] of [["notas/[a].md", "2026-02-01"], ["notas/a.md", "2026-03-01"]]) {
    writeFileSync(join(dir, nota), "corpo");
    git(`${dia}T00:00:00Z`, "add", "-A");
    git(`${dia}T00:00:00Z`, "commit", "-m", "nota");
  }
  assert.equal(isFullGitHistory(dir), true);
  assert.equal(noteUpdatedAt(dir, "notas/[a].md", "corpo", 0, true), sec("2026-02-01T00:00:00Z"));
  assert.equal(noteUpdatedAt(dir, "notas/a.md", "---\nupdated: 01-01-2026\n---\n", 0, false), sec("2026-01-01T00:00:00Z"));
});

test("updated_at vai para os metadados, mas não muda o ID do trecho", () => {
  const dir = vault();
  writeFileSync(join(dir, "notas/a.md"), "---\nupdated: 20-12-2026\n---\ncorpo");
  const [c] = readChunks(dir, ["notas"]);
  assert.equal(toRow("id", c, []).metadata.updated_at, sec("2026-12-20T00:00:00Z"));
  assert.equal(chunkId("m", c), chunkId("m", { ...c, updatedAt: 1 }));
});
