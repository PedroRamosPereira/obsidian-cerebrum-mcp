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

// Entende os dois formatos de tags do vault: `tags: [a, b]` (AGENTS.md) e a lista em bloco
// (`tags:` seguido de `- a`), que é o que os templates do Obsidian geram.
export function parse(text) {
  const { fm, body } = split(text);
  const inline = fm.match(/^tags:[ \t]*\[(.*?)\]/m)?.[1];
  const block = fm.match(/^tags:[ \t]*\n((?:[ \t]*-[ \t]+.*(?:\n|$))+)/m)?.[1];
  const raw = inline !== undefined ? inline.split(",") : block ? block.split("\n").map((l) => l.replace(/^[ \t]*-[ \t]+/, "")) : [];
  return { body, tags: raw.map(clean).filter(Boolean) };
}
