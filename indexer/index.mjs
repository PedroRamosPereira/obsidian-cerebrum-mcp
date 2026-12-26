// uso: node indexer/index.mjs <pasta-do-vault> [--state=.indexer-state.json] [--full]   (Node 20+, sem dependências)
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { execFileSync } from "node:child_process";
import { parse } from "./frontmatter.mjs";
import { chunkHash, chunkId, diffChunks, loadState, saveState } from "./incremental.mjs";

const args = process.argv.slice(2);
const VAULT = args.find((a) => !a.startsWith("--"));
const STATE_FILE = args.find((a) => a.startsWith("--state="))?.slice(8) ?? process.env.INDEX_STATE_FILE ?? "";
const FULL_MODE = args.includes("--full") || process.env.FORCE_REINDEX === "true";

const INDEX = "obsidian";
const MODEL = "@cf/google/embeddinggemma-2";
const INCLUDE = ["projetos", "estudos", "notas"]; // linkedin/ fica fora até você decidir
const MAX_TOK = 400, MIN_TOK = 40, BATCH = 16, UPSERT_BATCH = 5000;
const { CLOUDFLARE_ACCOUNT_ID: ACC, CLOUDFLARE_API_TOKEN: TOKEN } = process.env;
const tok = (s) => Math.max(1, Math.round(s.length / 3.5));

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.name.endsWith(".md")) yield p;
  }
}

function chunk(body) {
  const secs = [];
  let cur = { title: "", lines: [] }, fence = false;
  for (const line of body.split("\n")) {
    if (/^```/.test(line)) fence = !fence;
    const h = !fence && line.match(/^#{1,3} (.+)/);
    if (h && cur.lines.join("").trim()) { secs.push(cur); cur = { title: "", lines: [] }; }
    if (h && !cur.title) cur.title = h[1].trim();
    cur.lines.push(line);
  }
  if (cur.lines.join("").trim()) secs.push(cur);

  const out = [];
  for (const s of secs) {
    let buf = "";
    for (const para of s.lines.join("\n").trim().split(/\n\s*\n/)) {
      if (buf && tok(buf + para) > MAX_TOK) { out.push({ title: s.title, text: buf.trim() }); buf = ""; }
      buf += para + "\n\n";
    }
    if (buf.trim()) out.push({ title: s.title, text: buf.trim() });
  }
  return out.reduce((acc, c) => {
    const prev = acc.at(-1);
    if (prev && tok(c.text) < MIN_TOK && tok(prev.text + c.text) <= MAX_TOK) prev.text += "\n" + c.text;
    else acc.push(c);
    return acc;
  }, []);
}

async function embed(texts) {
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACC}/ai/run/${MODEL}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ input: texts }),
  });
  const j = await r.json();
  if (!j.success) throw new Error(JSON.stringify(j.errors));
  // o modelo devolve { data: [{ object, index, embedding: [...] }] }, um item por entrada, na ordem
  const vecs = j.result.data?.map((d) => d.embedding ?? d);
  if (vecs?.length !== texts.length || vecs[0]?.length !== 768)
    throw new Error("formato de embedding inesperado: " + JSON.stringify(j.result).slice(0, 300));
  return vecs;
}

const prepared = [];
for (const top of INCLUDE) {
  let files = [];
  try { files = [...walk(join(VAULT, top))]; } catch { continue; } // pasta pode não existir
  for (const file of files) {
    const path = relative(VAULT, file).split(sep).join("/");
    const { body, tags } = parse(readFileSync(file, "utf8").replace(/\r\n/g, "\n"));
    const parts = path.split("/");
    chunk(body).forEach((c, i) => {
      const embedText = `title: ${path} > ${c.title || "none"} | text: ${c.text}`;
      const metadata = {
        path,
        title: c.title,
        folder: parts[0],
        project: parts[0] === "projetos" && parts.length > 2 ? parts[1] : "-",
        tag: tags[0] ?? "-",
        text: c.text.slice(0, 6000),
      };
      prepared.push({
        id: chunkId(path, i),
        hash: chunkHash(embedText, metadata),
        embedText,
        metadata,
      });
    });
  }
}

// trava contra clone vazio: sem isso a limpeza abaixo apagaria o índice inteiro
if (!prepared.length) throw new Error("nenhum chunk gerado, abortando");

const prevState = FULL_MODE ? null : loadState(STATE_FILE);
const diff = diffChunks(prepared, prevState);

const rows = [];
for (let i = 0; i < diff.changed.length; i += BATCH) {
  const batch = diff.changed.slice(i, i + BATCH);
  const vecs = await embed(batch.map((c) => c.embedText));
  batch.forEach((c, k) => {
    rows.push({
      id: c.id,
      values: vecs[k],
      metadata: c.metadata,
    });
  });
}

for (let i = 0; i < rows.length; i += UPSERT_BATCH) {
  const part = rows.slice(i, i + UPSERT_BATCH);
  writeFileSync("vectors.ndjson", part.map((r) => JSON.stringify(r)).join("\n"));
  execFileSync("npx", ["wrangler", "vectorize", "upsert", INDEX, "--file=vectors.ndjson"], { stdio: "inherit" });
}

// remove vetores de notas apagadas ou de chunks que deixaram de existir
let stale = diff.removed;
if (diff.full) {
  const keep = new Set(prepared.map((r) => r.id));
  stale = [];
  let cursor;
  do {
    const argsList = ["wrangler", "vectorize", "list-vectors", INDEX, "--count=1000", "--json"];
    if (cursor) argsList.push(`--cursor=${cursor}`);
    const out = JSON.parse(execFileSync("npx", argsList, { encoding: "utf8" })); // confira esse formato na 1ª execução
    for (const v of out.vectors ?? []) if (!keep.has(v.id ?? v)) stale.push(v.id ?? v);
    cursor = out.isTruncated ? out.nextCursor : undefined;
  } while (cursor);
}
for (let i = 0; i < stale.length; i += 100)
  execFileSync("npx", ["wrangler", "vectorize", "delete-vectors", INDEX, "--ids", ...stale.slice(i, i + 100)], { stdio: "inherit" });

saveState(STATE_FILE, diff.nextState);
console.log(`${rows.length} chunks gravados (${diff.unchangedCount} sem mudança), ${stale.length} removidos`);
