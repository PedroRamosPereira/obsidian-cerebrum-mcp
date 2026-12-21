// uso: node --test indexer/incremental.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chunkHash, chunkId, diffChunks, loadState, saveState } from "./incremental.mjs";

test("primeira execução (prevChunks=null) marca todos os chunks como full", () => {
  const items = [
    { id: chunkId("a.md", 0), hash: chunkHash("t1", { tag: "x" }) },
    { id: chunkId("b.md", 0), hash: chunkHash("t2", { tag: "y" }) },
  ];
  const d = diffChunks(items, null);
  assert.equal(d.full, true);
  assert.equal(d.changed.length, 2);
  assert.deepEqual(d.removed, []);
  assert.equal(d.unchangedCount, 0);
});

test("execução incremental detecta apenas alterados, novos e removidos", () => {
  const idA = chunkId("a.md", 0);
  const idB = chunkId("b.md", 0);
  const idC = chunkId("c.md", 0);
  const idOld = chunkId("removida.md", 0);

  const hashA = chunkHash("igual", { tag: "a" });
  const hashBOld = chunkHash("antes", { tag: "b" });
  const hashBNew = chunkHash("depois", { tag: "b" });
  const hashC = chunkHash("nova", { tag: "c" });

  const prev = { [idA]: hashA, [idB]: hashBOld, [idOld]: "deadbeef" };
  const current = [
    { id: idA, hash: hashA },
    { id: idB, hash: hashBNew },
    { id: idC, hash: hashC },
  ];

  const d = diffChunks(current, prev);
  assert.equal(d.full, false);
  assert.deepEqual(d.changed.map((x) => x.id), [idB, idC]);
  assert.deepEqual(d.removed, [idOld]);
  assert.equal(d.unchangedCount, 1);
});

test("mudança apenas de metadado altera o hash do chunk", () => {
  assert.notEqual(
    chunkHash("mesmo texto", { tag: "a", title: "T" }),
    chunkHash("mesmo texto", { tag: "b", title: "T" }),
  );
});

test("saveState e loadState persistem estado e ignoram arquivo ausente ou corrompido", () => {
  const dir = mkdtempSync(join(tmpdir(), "inc-state-"));
  try {
    const file = join(dir, "state.json");
    assert.equal(loadState(file), null);
    saveState(file, { abc: "123" });
    assert.deepEqual(loadState(file), { abc: "123" });

    writeFileSync(file, "{invalido");
    assert.equal(loadState(file), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
