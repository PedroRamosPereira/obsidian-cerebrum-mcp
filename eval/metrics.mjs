// Contas da avaliação, sem rede.

// caminhos das notas no texto devolvido por search_notes, na ordem e sem repetir
export const paths = (text) => [
  ...new Set([...text.matchAll(/(?:^|\n\n---\n\n)\[-?\d+\.\d+\] (.+?\.md) > /g)].map((m) => m[1])),
];

// recall@5: parte das notas esperadas que está entre as 5 primeiras
export const recall = (found, expected, k = 5) => {
  const want = new Set(expected);
  return found.slice(0, k).filter((p) => want.has(p)).length / want.size;
};

// 1 / posição da primeira nota esperada, ou 0 se nenhuma apareceu; o MRR é a média disso
export const reciprocalRank = (found, expected) => {
  const i = found.findIndex((p) => expected.includes(p));
  return i < 0 ? 0 : 1 / (i + 1);
};

export const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
