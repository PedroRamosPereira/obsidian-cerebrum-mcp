// Roda o indexador de verdade, com `npx wrangler` e a API de embeddings trocados por versões falsas. Não usa rede.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const INDEXER = join(dirname(fileURLToPath(import.meta.url)), "index.mjs");

// Índice falso: guarda os IDs em ids.json e anota cada operação em log.ndjson. Lista 2 por página para testar o cursor.
const NPX = `#!/usr/bin/env node
const fs = require("node:fs");
const [, , , , op, , ...args] = process.argv;
if (process.argv[3] === "d1") {
  const db = new Set(JSON.parse(fs.readFileSync("d1.json", "utf8")));
  const file = args.find((a) => a.startsWith("--file="))?.slice(7);
  fs.appendFileSync("log.ndjson", JSON.stringify([file ? "d1-file" : "d1-select", db.size]) + "\\n");
  if (!file) { console.log(JSON.stringify([{ results: [...db].map((id) => ({ id })), success: true }])); process.exit(0); }
  const sql = fs.readFileSync(file, "utf8");
  for (const [, id] of sql.matchAll(/^DELETE FROM chunks WHERE id = '(.*?)';/gm)) db.delete(id);
  for (const [, id] of sql.matchAll(/^INSERT INTO chunks .*? VALUES \\('(.*?)'/gm)) db.add(id);
  fs.writeFileSync("d1.json", JSON.stringify([...db]));
  process.exit(0);
}
const ids = new Set(JSON.parse(fs.readFileSync("ids.json", "utf8")));
const log = (n) => fs.appendFileSync("log.ndjson", JSON.stringify([op, n]) + "\\n");
if (op === "list-vectors") {
  const from = Number(args.find((a) => a.startsWith("--cursor="))?.slice(9) ?? 0), all = [...ids];
  if (!from) log(all.length);
  console.log(JSON.stringify({ vectors: all.slice(from, from + 2).map((id) => ({ id })), isTruncated: from + 2 < all.length, nextCursor: String(from + 2) }));
} else if (op === "upsert") {
  if (fs.existsSync("falhar")) process.exit(1);
  const rows = fs.readFileSync("vectors.ndjson", "utf8").split("\\n").map((l) => JSON.parse(l));
  rows.forEach((r) => ids.add(r.id)); log(rows.length);
} else if (op === "delete-vectors") {
  args.slice(1).forEach((id) => ids.delete(id)); log(args.length - 1);
} else process.exit(2);
fs.writeFileSync("ids.json", JSON.stringify([...ids]));
`;
const FETCH = `import { appendFileSync, existsSync, readFileSync } from "node:fs";
globalThis.fetch = async (_url, { body }) => {
  const { input } = JSON.parse(body);
  appendFileSync("log.ndjson", JSON.stringify(["embed", input.length]) + "\\n");
  if (existsSync("resposta.json")) {
    const { status, body } = JSON.parse(readFileSync("resposta.json", "utf8"));
    return new Response(body, { status });
  }
  return Response.json({ success: true, result: { data: input.map(() => ({ embedding: Array(768).fill(0) })) } });
};`;

function setup(ids = []) {
  const dir = mkdtempSync(join(tmpdir(), "indexador-"));
  writeFileSync(join(dir, "npx"), NPX);
  chmodSync(join(dir, "npx"), 0o755);
  writeFileSync(join(dir, "fetch.mjs"), FETCH);
  writeFileSync(join(dir, "ids.json"), JSON.stringify(ids));
  const note = (path, body) => {
    mkdirSync(dirname(join(dir, "vault", path)), { recursive: true });
    writeFileSync(join(dir, "vault", path), body);
  };
  for (const top of ["projetos", "estudos", "notas"]) note(`${top}/n.md`, `# ${top}\ntexto de ${top}`);
  const run = (env = {}) => {
    rmSync(join(dir, "log.ndjson"), { force: true });
    const r = spawnSync(process.execPath, ["--import", "./fetch.mjs", INDEXER, "vault"], {
      cwd: dir, encoding: "utf8", env: { ...process.env, D1_DATABASE: "", PATH: dir + delimiter + process.env.PATH, ...env },
    });
    const log = existsSync(join(dir, "log.ndjson")) ? readFileSync(join(dir, "log.ndjson"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
    return { ...r, log };
  };
  return { dir, note, run, ids: () => JSON.parse(readFileSync(join(dir, "ids.json"), "utf8")) };
}

test("pasta de INCLUDE ausente aborta com erro claro, antes de qualquer operação", () => {
  const t = setup(["antigo"]);
  rmSync(join(t.dir, "vault/notas"), { recursive: true });
  const r = t.run();
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /pasta.*notas/);
  assert.deepEqual(r.log, []);
  assert.deepEqual(t.ids(), ["antigo"]);
});

test("só gera embeddings do que é novo e só apaga depois de gravar", () => {
  const t = setup(["antigo"]);
  assert.deepEqual(t.run().log, [["list-vectors", 1], ["embed", 3], ["upsert", 3], ["delete-vectors", 1]]);
  assert.equal(t.ids().length, 3);

  t.note("notas/n.md", "# notas\ntexto novo");
  assert.deepEqual(t.run().log, [["list-vectors", 3], ["embed", 1], ["upsert", 1], ["delete-vectors", 1]]);
  assert.equal(t.ids().length, 3);
});

test("sem nada novo não gera embeddings nem grava, mas ainda apaga o que sobrou", () => {
  const t = setup();
  t.note("notas/extra.md", "# extra\ntexto extra");
  t.run();
  const r = t.run();
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.log, [["list-vectors", 4]]);

  rmSync(join(t.dir, "vault/notas/extra.md"));
  assert.deepEqual(t.run().log, [["list-vectors", 4], ["delete-vectors", 1]]);
  assert.equal(t.ids().length, 3);
});

test("se a gravação falha, os vetores antigos continuam no índice", () => {
  const t = setup(["antigo"]);
  writeFileSync(join(t.dir, "falhar"), "");
  const r = t.run();
  assert.notEqual(r.status, 0);
  assert.deepEqual(r.log, [["list-vectors", 1], ["embed", 3]]);
  assert.deepEqual(t.ids(), ["antigo"]);
});

test("trechos idênticos na mesma nota viram um vetor só", () => {
  const t = setup();
  const sec = "# Igual\n" + "palavra ".repeat(60);
  t.note("notas/dupla.md", `${sec}\n${sec}`);
  assert.deepEqual(t.run().log, [["list-vectors", 0], ["embed", 4], ["upsert", 4]]);
});

test("vault sem nenhuma nota aborta sem tocar no índice", () => {
  const t = setup(["antigo"]);
  for (const top of ["projetos", "estudos", "notas"]) rmSync(join(t.dir, `vault/${top}/n.md`));
  const r = t.run();
  assert.notEqual(r.status, 0);
  assert.deepEqual(r.log, []);
});

test("resposta ruim da API de embeddings aborta sem gravar nem apagar", () => {
  const vec = (n) => ({ embedding: Array(n).fill(0) });
  const ok = (data) => JSON.stringify({ success: true, result: { data } });
  const cases = [
    [502, "<html>fora do ar</html>", /Workers AI respondeu 502: <html>fora do ar/],
    [200, ok([vec(768), vec(768), vec(3)]), /formato de embedding inesperado/], // só o último com dimensão errada
    [200, ok([vec(768), vec(768), null]), /formato de embedding inesperado/],
    [200, ok([vec(768)]), /formato de embedding inesperado/],
  ];
  for (const [status, body, error] of cases) {
    const t = setup(["antigo"]);
    writeFileSync(join(t.dir, "resposta.json"), JSON.stringify({ status, body }));
    const r = t.run();
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, error);
    assert.deepEqual(r.log, [["list-vectors", 1], ["embed", 3]]);
    assert.deepEqual(t.ids(), ["antigo"]);
  }
});

test("com D1_DATABASE, sincroniza só a diferença, e só depois do Vectorize", () => {
  const t = setup();
  t.run(); // índice do Vectorize já pronto antes de o D1 ser ligado
  writeFileSync(join(t.dir, "d1.json"), JSON.stringify(["antigo"]));
  const d1 = () => JSON.parse(readFileSync(join(t.dir, "d1.json"), "utf8")).sort();
  const env = { D1_DATABASE: "banco" };

  assert.deepEqual(t.run(env).log, [["list-vectors", 3], ["d1-select", 1], ["d1-file", 1]]);
  assert.deepEqual(d1(), t.ids().sort());
  assert.deepEqual(t.run(env).log, [["list-vectors", 3], ["d1-select", 3]]);

  rmSync(join(t.dir, "d1.json")); // D1 fora do ar: a execução falha, mas o Vectorize já foi atualizado
  t.note("notas/nova.md", "# nova\ntexto novo");
  const r = t.run(env);
  assert.notEqual(r.status, 0);
  assert.equal(t.ids().length, 4);
});
