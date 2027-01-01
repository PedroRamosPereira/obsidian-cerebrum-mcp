// uso: node indexer/index.mjs <pasta-do-vault>   (Node 20+, sem dependências)
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { parse } from "./frontmatter.mjs";

const VAULT = process.argv[2];
const INDEX = "obsidian";
const MODEL = "@cf/google/embeddinggemma-2";
const INCLUDE = ["projetos", "estudos", "notas"]; // linkedin/ fica fora até você decidir
const MAX_TOK = 400, MIN_TOK = 40, BATCH = 16;
const { CLOUDFLARE_ACCOUNT_ID: ACC, CLOUDFLARE_API_TOKEN: TOKEN } = process.env;
const tok = (s) => Math.max(1, Math.round(s.length / 3.5));

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.isFile() && e.name.endsWith(".md")) yield p;
  }
}

function chunk(body) {
  const secs = [];
  let cur = { title: "", lines: [] }, fence = ""; // marca que abriu a cerca de código
  for (const line of body.split("\n")) {
    // ``` ou ~~~; só fecha com o mesmo caractere, no mesmo tamanho ou maior, sem texto depois
    const [, mark, rest] = line.match(/^(`{3,}|~{3,})(.*)/) ?? [];
    if (mark && !fence) { if (mark[0] === "~" || !rest.includes("`")) fence = mark; }
    else if (mark?.startsWith(fence) && !rest.trim()) fence = "";
    const h = !fence && line.match(/^#{1,3} (.+)/);
    if (h && cur.lines.join("").trim()) { secs.push(cur); cur = { title: "", lines: [] }; }
    if (h && !cur.title) cur.title = h[1].trim();
    cur.lines.push(line);
  }
  if (cur.lines.join("").trim()) secs.push(cur);

  const out = [];
  for (const s of secs) {
    let buf = "";
    const paras = [];
    let curPara = [], inFence = false;
    for (const line of s.lines) {
      if (/^```/.test(line)) inFence = !inFence;
      if (!inFence && !line.trim()) {
        if (curPara.length) { paras.push(curPara.join("\n")); curPara = []; }
      } else {
        curPara.push(line);
      }
    }
    if (curPara.length) paras.push(curPara.join("\n"));
    for (const para of paras) {
      if (buf && tok(buf + para) > MAX_TOK) { out.push({ title: s.title, text: buf.trim() }); buf = ""; }
      buf += para + "\n\n";
    }
    if (buf.trim()) out.push({ title: s.title, text: buf.trim() });
  }
  return out.reduce((acc, c) => {
    const prev = acc.at(-1);
    if (prev && tok(c.text) < MIN_TOK && tok(prev.text + c.text) <= MAX_TOK) prev.text += "\n\n" + c.text;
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
  if (!r.ok) throw new Error(`Workers AI respondeu ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const j = await r.json();
  if (!j.success) throw new Error(JSON.stringify(j.errors));
  // o modelo devolve { data: [{ object, index, embedding: [...] }] }, um item por entrada, na ordem
  const vecs = j.result?.data?.map((d) => d?.embedding ?? d);
  if (!Array.isArray(vecs) || vecs.length !== texts.length || !vecs.every((v) => Array.isArray(v) && v.length === 768))
    throw new Error("formato de embedding inesperado: " + JSON.stringify(j.result).slice(0, 300));
  return vecs;
}

const chunks = [];
for (const top of INCLUDE) {
  let files = [];
  try { files = [...walk(join(VAULT, top))]; } catch (e) { if (e?.code === "ENOENT") continue; throw e; } // pasta pode não existir
  for (const file of files) {
    const path = relative(VAULT, file).split(sep).join("/");
    const { body, tags } = parse(readFileSync(file, "utf8").replace(/\r\n/g, "\n"));
    chunk(body).forEach((c, i) => chunks.push({ path, i, tags, ...c }));
  }
}

// Vectorize limita metadados a 10 KiB (10.240 bytes) por vetor; evita corte em UTF-8 e escape JSON.
function fitText(meta, text, maxBytes = 10240) {
  const chars = Array.from(text).slice(0, 6000);
  let lo = 0, hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (Buffer.byteLength(JSON.stringify({ ...meta, text: chars.slice(0, mid).join("") }), "utf8") <= maxBytes) lo = mid;
    else hi = mid - 1;
  }
  return chars.slice(0, lo).join("");
}

const rows = [];
for (let i = 0; i < chunks.length; i += BATCH) {
  const batch = chunks.slice(i, i + BATCH);
  const vecs = await embed(batch.map((c) => `title: ${c.path} > ${c.title || 'none'} | text: ${c.text}`));
  batch.forEach((c, k) => {
    const parts = c.path.split("/");
    const meta = {
      path: c.path,
      title: c.title,
      folder: parts[0],
      project: parts[0] === "projetos" && parts.length > 2 ? parts[1] : "-",
      tag: c.tags[0] ?? "-",
    };
    rows.push({
      id: createHash("sha1").update(`${c.path}#${c.i}`).digest("hex").slice(0, 32),
      values: vecs[k],
      metadata: { ...meta, text: fitText(meta, c.text) },
    });
  });
}

// trava contra clone vazio: sem isso a limpeza abaixo apagaria o índice inteiro
if (!rows.length) throw new Error("nenhum chunk gerado, abortando");

// ponytail: um arquivo só; divida em lotes de 5.000 se o vault passar disso
writeFileSync("vectors.ndjson", rows.map((r) => JSON.stringify(r)).join("\n"));
execFileSync("npx", ["wrangler", "vectorize", "upsert", INDEX, "--file=vectors.ndjson"], { stdio: "inherit" });

// remove vetores de notas apagadas ou de chunks que deixaram de existir
const keep = new Set(rows.map((r) => r.id));
const stale = [];
let cursor;
do {
  const args = ["wrangler", "vectorize", "list-vectors", INDEX, "--count=1000", "--json"];
  if (cursor) args.push(`--cursor=${cursor}`);
  const out = JSON.parse(execFileSync("npx", args, { encoding: "utf8" })); // confira esse formato na 1ª execução
  for (const v of out.vectors ?? []) if (!keep.has(v.id ?? v)) stale.push(v.id ?? v);
  cursor = out.isTruncated ? out.nextCursor : undefined;
} while (cursor);
for (let i = 0; i < stale.length; i += 100)
  execFileSync("npx", ["wrangler", "vectorize", "delete-vectors", INDEX, "--ids", ...stale.slice(i, i + 100)], { stdio: "inherit" });

console.log(`${rows.length} chunks gravados, ${stale.length} removidos`);
