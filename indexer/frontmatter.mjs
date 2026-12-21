const clean = (s) => s.trim().replace(/^(["'])(.*)\1$/, "$2");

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
