import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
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

test("chunk respeita cercas de quatro crases e de til", () => {
  for (const [open, inner] of [["````md", "```"], ["~~~", "```"], ["~~~~", "~~~"]]) {
    const close = open.match(/^(`+|~+)/)[0];
    const out = chunk(`# A\n${long("um")}\n${open}\n${inner}\n# dentro\n${close}\n# B\n${long("dois")}`);
    assert.deepEqual(out.map((c) => c.title), ["A", "B"], open);
  }
});

test("chunk não divide bloco de código com linha em branco, em qualquer tipo de cerca", () => {
  for (const mark of ["```", "````", "~~~"]) {
    const code = `${mark}\n${long("antes")}\n\n${"x ".repeat(500)}\n\n${long("depois")}\n${mark}`;
    const out = chunk(`# A\n${long("intro")}\n\n${code}\n\n${long("fim")}`);
    assert.equal(out.filter((c) => c.text.includes(code)).length, 1, mark);
  }
});

test("chunk separa com linha em branco o trecho curto juntado ao anterior", () => {
  assert.match(chunk(`# A\n${long("um")}\n# B\ncurto`)[0].text, /um\n\n# B\ncurto$/);
});

test("readChunks ignora links simbólicos e entradas que não são arquivo", () => {
  const dir = vault({ "notas/a.md": "corpo", "fora.md": "segredo" });
  symlinkSync(join(dir, "fora.md"), join(dir, "notas/link.md"));
  symlinkSync(join(dir, "nada.md"), join(dir, "notas/quebrado.md"));
  assert.deepEqual(readChunks(dir, ["notas"]).map((c) => c.path), ["notas/a.md"]);
});

test("readChunks pula pastas de configuração em qualquer nível, sem diferenciar maiúsculas", () => {
  const dir = vault({ "notas/a.md": "corpo", "notas/.obsidian/b.md": "não", "notas/x/.Claude/c.md": "não", "notas/x.claude/d.md": "corpo" });
  assert.deepEqual(readChunks(dir, ["notas"]).map((c) => c.path).sort(), ["notas/a.md", "notas/x.claude/d.md"]);
});

test("readChunks propaga erro de leitura em vez de pular a pasta", { skip: process.getuid?.() === 0 && "root ignora permissões" }, () => {
  const dir = vault({ "notas/a.md": "corpo", "notas/sub/b.md": "corpo" });
  chmodSync(join(dir, "notas/sub"), 0);
  try { assert.throws(() => readChunks(dir, ["notas"]), { code: "EACCES" }); }
  finally { chmodSync(join(dir, "notas/sub"), 0o755); }
});

test("readChunks lê só as pastas pedidas, com tags e caminho relativo", () => {
  const dir = vault({ "projetos/x/n.md": "---\ntags: [t1, t2]\n---\n# T\r\ncorpo", "projetos/x/a.txt": "não", "linkedin/p.md": "não" });
  const [c, ...rest] = readChunks(dir, ["projetos"]);
  assert.equal(rest.length, 0);
  assert.deepEqual([c.path, c.title, c.tags, c.text], ["projetos/x/n.md", "T", ["t1", "t2"], "# T\ncorpo"]);
});

test("embedText e toRow montam o texto e os metadados do vetor", () => {
  const c = { path: "projetos/x/n.md", title: "", tags: [], text: "corpo" };
  assert.equal(embedText(c), "title: projetos/x/n.md > none | text: corpo");
  const { id, values, metadata } = toRow("id1", c, [1]);
  assert.equal(id, "id1");
  assert.deepEqual(values, [1]);
  assert.deepEqual(metadata, { path: "projetos/x/n.md", title: "", folder: "projetos", project: "x", tag: "-", tag2: "-", tag3: "-", tags: "-", text: "corpo" });
  assert.equal(toRow("id1", { ...c, path: "projetos/solta.md" }, []).metadata.project, "-");
});

test("toRow limita os metadados a 10 KiB sem quebrar caracteres", () => {
  const size = (text) => {
    const { metadata } = toRow("id1", { path: "notas/a.md", title: "T", tags: [], text }, []);
    assert.ok(text.startsWith(metadata.text));
    assert.ok(metadata.text.isWellFormed());
    return Buffer.byteLength(JSON.stringify(metadata));
  };
  for (const ch of ["😀", "ã", '"', "\n"]) {
    const n = size(ch.repeat(8000));
    assert.ok(n <= 10240 && n > 10240 - 5, `${JSON.stringify(ch)}: ${n}`);
  }
  assert.ok(size("a".repeat(8000)) < 6200); // o teto de 6.000 caracteres continua valendo
});

test("chunkId depende de modelo, caminho, título, tags e texto", () => {
  const c = { path: "notas/a.md", title: "T", tags: ["x"], text: "corpo" };
  const id = chunkId("m1", c);
  assert.match(id, /^[0-9a-f]{32}$/);
  const others = [
    chunkId("m2", c),
    ...[{ path: "notas/b.md" }, { title: "U" }, { tags: ["y"] }, { text: "outro" }].map((d) => chunkId("m1", { ...c, ...d })),
  ];
  assert.equal(new Set([id, ...others]).size, 6);
});
