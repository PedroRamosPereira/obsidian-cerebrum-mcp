const clean = (s) => s.trim().replace(/^(["'])(.*)\1$/, "$2");

// Entende os dois formatos de tags do vault: `tags: [a, b]` (AGENTS.md) e a lista em bloco
// (`tags:` seguido de `- a`), que é o que os templates do Obsidian geram.
export function parse(text) {
  const input = text.replace(/^\uFEFF/, "");
  const m = input.match(/^---\n([\s\S]*?)\n---\n?/);
  const fm = m?.[1] ?? "";
  const inline = fm.match(/^tags:[ \t]*\[(.*?)\]/m)?.[1];
  const block = fm.match(/^tags:[ \t]*\n((?:[ \t]*-[ \t]+.*(?:\n|$))+)/m)?.[1];
  const raw = inline !== undefined ? inline.split(",") : block ? block.split("\n").map((l) => l.replace(/^[ \t]*-[ \t]+/, "")) : [];
  return { body: m ? input.slice(m[0].length) : input, tags: raw.map(clean).filter(Boolean) };
}
