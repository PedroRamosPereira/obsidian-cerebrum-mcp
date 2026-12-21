import { test } from "node:test";
import assert from "node:assert/strict";
import { applyBoost, isBoostEnabled, parseFolderWeights, recencyBonus } from "../src/boost.ts";
import { parseFrontmatterDate } from "../indexer/dates.mjs";

test("isBoostEnabled fica desligado por padrão e só liga com 'true'", () => {
  assert.equal(isBoostEnabled(undefined), false);
  assert.equal(isBoostEnabled("false"), false);
  assert.equal(isBoostEnabled("true"), true);
});

test("parseFrontmatterDate entende DD-MM-YYYY e YYYY-MM-DD (preferindo updated sobre created)", () => {
  assert.equal(
    parseFrontmatterDate("---\ncreated: 08-12-2026\n---\n# T"),
    Math.floor(Date.parse("2026-12-08T00:00:00Z") / 1000),
  );
  assert.equal(
    parseFrontmatterDate("---\ncreated: 08-12-2026\nupdated: 2026-12-20\n---\n# T"),
    Math.floor(Date.parse("2026-12-20T00:00:00Z") / 1000),
  );
  assert.equal(parseFrontmatterDate("sem frontmatter"), null);
});

test("recencyBonus decai com a idade e devolve 0 quando sem timestamp", () => {
  const now = 1_800_000_000;
  assert.equal(recencyBonus(undefined, now), 0);
  const today = recencyBonus(now, now, 0.05, 30);
  const old = recencyBonus(now - 90 * 86400, now, 0.05, 30);
  assert.equal(today, 0.05);
  assert.ok(old > 0 && old < 0.005);
});

test("applyBoost promove nota recente em projetos/ quando scores são próximos", () => {
  const now = 1_800_000_000;
  const matches = [
    { id: "velha", score: 0.82, metadata: { folder: "notas", updated_at: now - 120 * 86400 } },
    { id: "ativa", score: 0.78, metadata: { folder: "projetos", updated_at: now - 1 * 86400 } },
  ];
  const out = applyBoost(matches, {
    nowSec: now,
    topK: 2,
    folderWeights: parseFolderWeights("projetos:0.05,notas:0.01"),
    recencyWeight: 0.05,
  });
  assert.deepEqual(
    out.map((m) => m.id),
    ["ativa", "velha"],
  );
});
