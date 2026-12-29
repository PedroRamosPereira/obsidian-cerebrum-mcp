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
const FETCH = `import { appendFileSync } from "node:fs";
globalThis.fetch = async (_url, { body }) => {
  const { input } = JSON.parse(body);
  appendFileSync("log.ndjson", JSON.stringify(["embed", input.length]) + "\\n");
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
  const run = () => {
    rmSync(join(dir, "log.ndjson"), { force: true });
    const r = spawnSync(process.execPath, ["--import", "./fetch.mjs", INDEXER, "vault"], {
      cwd: dir, encoding: "utf8", env: { ...process.env, PATH: dir + delimiter + process.env.PATH },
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
