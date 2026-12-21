// Funções puras para validar dataset, extrair caminhos da resposta do MCP e calcular métricas de busca.

/**
 * Valida o formato de eval/perguntas.json.
 * Cada item precisa de `pergunta` (string não vazia) e `esperado` (array de caminhos .md não vazio).
 * Filtros opcionais: `project`, `folder`, `tag`.
 */
export function validateDataset(data) {
  const errors = [];
  if (!Array.isArray(data) || data.length === 0) {
    return { valid: false, errors: ["O dataset deve ser um array JSON com ao menos 1 pergunta."] };
  }
  data.forEach((item, idx) => {
    const label = `item[${idx}]`;
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      errors.push(`${label}: deve ser um objeto.`);
      return;
    }
    if (typeof item.pergunta !== "string" || !item.pergunta.trim()) {
      errors.push(`${label}.pergunta: deve ser uma string não vazia.`);
    }
    if (!Array.isArray(item.esperado) || item.esperado.length === 0) {
      errors.push(`${label}.esperado: deve ser um array não vazio de caminhos .md.`);
    } else if (!item.esperado.every((p) => typeof p === "string" && p.trim().endsWith(".md"))) {
      errors.push(`${label}.esperado: todos os caminhos devem ser strings terminadas em .md.`);
    }
    for (const key of ["project", "folder", "tag"]) {
      if (item[key] !== undefined && (typeof item[key] !== "string" || !item[key].trim())) {
        errors.push(`${label}.${key}: se informado, deve ser string não vazia.`);
      }
    }
  });
  return { valid: errors.length === 0, errors };
}

/**
 * Extrai a lista ordenada e sem duplicatas de caminhos de nota retornados por `search_notes`.
 * Formato esperado de cada bloco: `[0.812] pasta/nota.md > Título`
 */
export function extractPaths(searchText) {
  if (!searchText || typeof searchText !== "string") return [];
  const seen = new Set();
  const paths = [];
  for (const line of searchText.split(/\r?\n/)) {
    const m = line.match(/^\[[^\]]+\]\s+(.+?\.md)\s*>/);
    if (!m) continue;
    const p = m[1].trim();
    if (!seen.has(p)) {
      seen.add(p);
      paths.push(p);
    }
  }
  return paths;
}

/**
 * Extrai o texto do resultado de uma chamada JSON-RPC MCP (`tools/call`),
 * aceitando resposta JSON direta ou SSE (`data: {...}`).
 */
export function parseMcpText(rawBody, contentType = "") {
  let payload;
  if (contentType.includes("text/event-stream") || rawBody.trimStart().startsWith("event:") || rawBody.trimStart().startsWith("data:")) {
    const dataLines = rawBody
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trim())
      .filter(Boolean);
    for (let i = dataLines.length - 1; i >= 0; i--) {
      try {
        const parsed = JSON.parse(dataLines[i]);
        if (parsed.result || parsed.error) {
          payload = parsed;
          break;
        }
      } catch {
        // ignora eventos intermediários que não são JSON-RPC
      }
    }
  } else {
    payload = JSON.parse(rawBody);
  }
  if (!payload) throw new Error("Resposta MCP vazia ou inválida.");
  if (payload.error) throw new Error(`Erro MCP ${payload.error.code ?? ""}: ${payload.error.message ?? JSON.stringify(payload.error)}`);
  if (payload.result?.isError) {
    const msg = payload.result.content?.map((c) => c.text ?? "").join("\n") || "erro desconhecido";
    throw new Error(`Ferramenta search_notes retornou erro: ${msg}`);
  }
  return (payload.result?.content ?? []).map((c) => c.text ?? "").join("\n");
}

/**
 * Calcula recall@5, recall@10, recall@20, taxa de falha (1 - recall@20) e MRR.
 * Cada entrada em `entries` tem `{ pergunta, esperado: string[], encontrados: string[] }`.
 */
export function computeMetrics(entries) {
  if (!entries.length) {
    return { total: 0, recall5: 0, recall10: 0, recall20: 0, failureRate20: 0, mrr: 0, detalhes: [] };
  }

  let r5 = 0;
  let r10 = 0;
  let r20 = 0;
  let rrSum = 0;

  const detalhes = entries.map((e) => {
    const expectedSet = new Set(e.esperado);
    const firstIdx = e.encontrados.findIndex((p) => expectedSet.has(p));
    const rank = firstIdx === -1 ? null : firstIdx + 1;
    const hit5 = rank !== null && rank <= 5;
    const hit10 = rank !== null && rank <= 10;
    const hit20 = rank !== null && rank <= 20;
    const rr = rank !== null ? 1 / rank : 0;

    if (hit5) r5++;
    if (hit10) r10++;
    if (hit20) r20++;
    rrSum += rr;

    return {
      pergunta: e.pergunta,
      esperado: e.esperado,
      rank,
      hit5,
      hit10,
      hit20,
      rr: Number(rr.toFixed(4)),
      top5: e.encontrados.slice(0, 5),
    };
  });

  const n = entries.length;
  const recall5 = Number((r5 / n).toFixed(4));
  const recall10 = Number((r10 / n).toFixed(4));
  const recall20 = Number((r20 / n).toFixed(4));
  const failureRate20 = Number((1 - r20 / n).toFixed(4));
  const mrr = Number((rrSum / n).toFixed(4));

  return { total: n, recall5, recall10, recall20, failureRate20, mrr, detalhes };
}

/**
 * Compara o resumo atual com o anterior e devolve os deltas.
 */
export function compareResults(current, previous) {
  if (!previous) return null;
  const delta = (a, b) => Number(((a ?? 0) - (b ?? 0)).toFixed(4));
  return {
    previousDate: previous.date ?? null,
    recall5: delta(current.recall5, previous.recall5),
    recall10: delta(current.recall10, previous.recall10),
    recall20: delta(current.recall20, previous.recall20),
    mrr: delta(current.mrr, previous.mrr),
  };
}
