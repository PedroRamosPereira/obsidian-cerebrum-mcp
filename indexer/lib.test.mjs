import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { chunk, chunkId, embedText, readChunks, toRow } from "./lib.mjs";

const vault = (files) => {
  const dir = mkdtempSync(join(tmpdir(), "vault-"));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), body);
  }
  return dir;
};
const long = (w) => `${w} `.repeat(60).trim(); // passa do mínimo de 40 tokens, então não é juntado ao anterior

test("chunk corta em títulos e ignora # dentro de bloco de código", () => {
  const out = chunk(`# A\n${long("um")}\n\`\`\`\n# comentário\n\`\`\`\n## B\n${long("dois")}`);
  assert.deepEqual(out.map((c) => c.title), ["A", "B"]);
  assert.match(out[0].text, /# comentário/);
});

test("chunk junta trecho curto ao anterior e divide seção longa", () => {
  assert.equal(chunk(`# A\n${long("um")}\n# B\ncurto`).length, 1);
  assert.ok(chunk(Array(10).fill(long("palavra")).join("\n\n")).length > 1);
});

test("readChunks lê só as pastas pedidas, com tags e caminho relativo", () => {
  const dir = vault({ "projetos/x/n.md": "---\ntags: [t1, t2]\n---\n# T\r\ncorpo", "projetos/x/a.txt": "não", "linkedin/p.md": "não" });
  const [c, ...rest] = readChunks(dir, ["projetos"]);
  assert.equal(rest.length, 0);
  assert.deepEqual([c.path, c.title, c.tags, c.text], ["projetos/x/n.md", "T", ["t1", "t2"], "# T\ncorpo"]);
});

test("embedText e toRow montam o texto e os metadados do vetor", () => {
  const c = { path: "projetos/x/n.md", i: 0, title: "", tags: [], text: "corpo" };
  assert.equal(embedText(c), "title: projetos/x/n.md > none | text: corpo");
  const { id, values, metadata } = toRow(c, [1]);
  assert.match(id, /^[0-9a-f]{32}$/);
  assert.deepEqual(values, [1]);
  assert.deepEqual(metadata, { path: "projetos/x/n.md", title: "", folder: "projetos", project: "x", tag: "-", text: "corpo" });
  assert.equal(toRow({ ...c, path: "projetos/solta.md" }, []).metadata.project, "-");
});

test("chunkId depende de modelo, caminho, título, tags e texto, e não da posição", () => {
  const c = { path: "notas/a.md", i: 0, title: "T", tags: ["x"], text: "corpo" };
  const id = chunkId("m1", c);
  assert.match(id, /^[0-9a-f]{32}$/);
  assert.equal(chunkId("m1", { ...c, i: 5 }), id);
  const others = [
    chunkId("m2", c),
    ...[{ path: "notas/b.md" }, { title: "U" }, { tags: ["y"] }, { text: "outro" }].map((d) => chunkId("m1", { ...c, ...d })),
  ];
  assert.equal(new Set([id, ...others]).size, 6);
});
