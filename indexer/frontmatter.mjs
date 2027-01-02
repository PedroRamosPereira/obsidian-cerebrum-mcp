const clean = (s) => {
  const t = s.trim();
  const q = t.match(/^(["'])(.*?)\1(?:[ \t]+#.*)?$/);
  return (q ? q[2] : t.replace(/(?:^|[ \t]+)#.*$/, "")).trim();
};

// Separa o frontmatter (sem os ---) do corpo; aceita BOM e frontmatter vazio.
export function split(text) {
  const input = text.replace(/^\uFEFF/, "");
  const m = input.match(/^---\n(?:([\s\S]*?)\n)??---[ \t]*(?:\n|$)/);
  return { fm: m?.[1] ?? "", body: m ? input.slice(m[0].length) : input };
}

function parseList(fm, key) {
  const line = clean(fm.match(new RegExp(`^${key}:[ \\t]*(.*)$`, "m"))?.[1] ?? "");
  if (line) {
    if (line.startsWith("[[") && line.endsWith("]]")) return [line];
    if (line.startsWith("[") && line.endsWith("]")) {
      return line.slice(1, -1).split(",").map(clean).filter(Boolean);
    }
    return [line];
  }
  const block = fm.match(new RegExp(`^${key}:[ \\t]*\\n((?:[ \\t]*-[ \\t]+.*(?:\\n|$))+)`, "m"))?.[1];
  if (block) return block.split("\n").map((l) => clean(l.replace(/^[ \t]*-[ \t]+/, ""))).filter(Boolean);
  return [];
}

function cleanWikilink(value) {
  const m = value.match(/^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/);
  if (!m) return value;
  const target = m[1].trim();
  const label = m[2]?.trim();
  if (label && label.toLowerCase() !== target.toLowerCase()) return `${label} (${target})`;
  return target;
}

// Entende os dois formatos de tags do vault: `tags: [a, b]` (AGENTS.md) e a lista em bloco
// (`tags:` seguido de `- a`), que é o que os templates do Obsidian geram.
export function parse(text) {
  const { fm, body } = split(text);
  const inline = fm.match(/^tags:[ \t]*\[(.*?)\]/m)?.[1];
  const block = fm.match(/^tags:[ \t]*\n((?:[ \t]*-[ \t]+.*(?:\n|$))+)/m)?.[1];
  const raw = inline !== undefined ? inline.split(",") : block ? block.split("\n").map((l) => l.replace(/^[ \t]*-[ \t]+/, "")) : [];
  return { body, tags: raw.map(clean).filter(Boolean) };
}

// Extrai corpo e metadados úteis para contexto de embedding: tags, aliases e projeto.
export function parseFrontmatter(text) {
  const { fm } = split(text);
  const { body, tags } = parse(text);
  const aliases = [...new Set(parseList(fm, "aliases"))];
  const projetoList = parseList(fm, "projeto").map(cleanWikilink).filter(Boolean);
  return {
    body,
    tags: [...new Set(tags)],
    aliases,
    projeto: projetoList.join(", "),
  };
}

// Preserva a 1ª tag em `tag` (compatível com índice atual), adiciona `tag2`/`tag3` para
// índices de metadados do Vectorize e guarda todas as tags em `tags`.
export function tagMetadata(tags) {
  const uniq = [...new Set(tags)];
  return {
    tag: uniq[0] ?? "-",
    tag2: uniq[1] ?? "-",
    tag3: uniq[2] ?? "-",
    tags: uniq.length ? uniq.join(",") : "-",
  };
}
