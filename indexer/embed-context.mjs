import { createHash } from "node:crypto";

// Controla se o texto enviado ao modelo de embedding recebe campos do frontmatter:
// - "off" (padrão): comportamento atual inalterado
// - "real": acrescenta aliases, projeto e todas as tags da própria nota
// - "placebo": embaralha deterministicamente os campos entre notas (derangement) para
//   medir no `npm run eval` se eventual ganho vem do conteúdo real ou só de texto extra
export function parseFrontmatterMode(raw) {
  if (raw === undefined || raw === null) return "off";
  const norm = String(raw).trim().toLowerCase();
  if (!norm || norm === "off" || norm === "false" || norm === "0") return "off";
  if (norm === "real" || norm === "on" || norm === "true" || norm === "1") return "real";
  if (norm === "placebo") return "placebo";
  throw new Error(`EMBED_FRONTMATTER_MODE inválido: "${raw}". Use off, real ou placebo.`);
}

export function formatFrontmatterContext(ctx) {
  if (!ctx) return "";
  const parts = [];
  const aliases = Array.isArray(ctx.aliases) ? ctx.aliases.filter(Boolean) : [];
  const projeto = typeof ctx.projeto === "string" ? ctx.projeto.trim() : "";
  const tags = Array.isArray(ctx.tags) ? [...new Set(ctx.tags.filter(Boolean))] : [];

  if (aliases.length) parts.push(`aliases: ${aliases.join(", ")}`);
  if (projeto) parts.push(`projeto: ${projeto}`);
  if (tags.length) parts.push(`tags: ${tags.join(", ")}`);
  return parts.join(" | ");
}

// Monta exclusivamente o texto que vira vetor. O trecho devolvido nas buscas (`metadata.text`)
// permanece sempre o texto bruto do chunk, sem prefixos de frontmatter.
export function buildEmbedText({ path, title, text }, ctx, mode = "off") {
  const prefix = `title: ${path} > ${title || "none"}`;
  if (mode === "off") return `${prefix} | text: ${text}`;
  const fm = formatFrontmatterContext(ctx);
  if (!fm) return `${prefix} | text: ${text}`;
  return `${prefix} | ${fm} | text: ${text}`;
}

function makePrng(seed) {
  const digest = createHash("sha256").update(String(seed)).digest();
  let state = digest.readUInt32BE(0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Atribui o contexto de frontmatter por nota conforme o modo.
// Em "placebo", usa algoritmo de Sattolo (permutação cíclica sem ponto fixo) para garantir
// que toda nota receba o frontmatter de outra nota quando há 2+ notas, preservando a mesma
// distribuição de tamanho e formato do modo "real".
export function assignNoteContexts(notes, mode = "off", seed = "42") {
  const sorted = [...notes].sort((a, b) => a.path.localeCompare(b.path));
  const out = new Map();

  if (mode === "off") {
    for (const n of sorted) out.set(n.path, null);
    return out;
  }

  if (mode === "real") {
    for (const n of sorted) out.set(n.path, n.context ?? null);
    return out;
  }

  if (mode === "placebo") {
    const n = sorted.length;
    if (n <= 1) {
      for (const item of sorted) out.set(item.path, null);
      return out;
    }
    const perm = sorted.map((_, idx) => idx);
    const rand = makePrng(seed);
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rand() * i); // 0 <= j < i garante ausência de pontos fixos
      [perm[i], perm[j]] = [perm[j], perm[i]];
    }
    for (let i = 0; i < n; i++) {
      out.set(sorted[i].path, sorted[perm[i]].context ?? null);
    }
    return out;
  }

  throw new Error(`Modo desconhecido: ${mode}`);
}

// Hash determinístico do chunk que inclui o texto efetivamente embedado (compatível com o
// reindex incremental do PR #20: mudar frontmatter ou modo invalida o hash do chunk).
export function chunkEmbedHash(embedText, metadata) {
  return createHash("sha1").update(JSON.stringify({ embedText, metadata })).digest("hex");
}
