const clean = (s) => s.trim().replace(/^(["'])(.*)\1$/, "$2");

function parseList(fm, key) {
  const line = fm.match(new RegExp(`^${key}:[ \\t]*(.*)$`, "m"))?.[1]?.trim();
  if (line) {
    if (line.startsWith("[[") && line.endsWith("]]")) return [line];
    if (line.startsWith("[") && line.endsWith("]")) {
      return line.slice(1, -1).split(",").map(clean).filter(Boolean);
    }
    const val = clean(line);
    return val ? [val] : [];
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
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  const fm = m?.[1] ?? "";
  const inline = fm.match(/^tags:[ \t]*\[(.*?)\]/m)?.[1];
  const block = fm.match(/^tags:[ \t]*\n((?:[ \t]*-[ \t]+.*(?:\n|$))+)/m)?.[1];
  const raw = inline !== undefined ? inline.split(",") : block ? block.split("\n").map((l) => l.replace(/^[ \t]*-[ \t]+/, "")) : [];
  return { body: m ? text.slice(m[0].length) : text, tags: raw.map(clean).filter(Boolean) };
}

// Extrai corpo e metadados úteis para contexto de embedding: tags, aliases e projeto.
export function parseFrontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  const fm = m?.[1] ?? "";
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
