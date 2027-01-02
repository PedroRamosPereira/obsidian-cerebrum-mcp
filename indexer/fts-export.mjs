// Gera o SQL que sincroniza a tabela `chunks` (FTS5) do D1: apaga o que saiu do vault e grava o que é novo.
const sqlStr = (s) => `'${String(s ?? "").replace(/\0/g, "").replace(/'/g, "''")}'`;
const TEXT_COLUMNS = ["path", "title", "folder", "project", "tag", "text"];

export function buildFtsSql(rows, goneIds = []) {
  const lines = goneIds.map((id) => `DELETE FROM chunks WHERE id = ${sqlStr(id)};`);
  for (const { id, metadata: m } of rows) {
    const tags = m.tags && m.tags !== "-" ? `,${m.tags},` : ""; // vírgula nas pontas: o filtro procura ",tag,"
    lines.push(
      `INSERT INTO chunks (id, ${TEXT_COLUMNS.join(", ")}, tags, updated_at) VALUES (` +
        `${[id, ...TEXT_COLUMNS.map((c) => m[c]), tags].map(sqlStr).join(", ")}, ${Number(m.updated_at) || 0});`,
    );
  }
  return lines.join("\n") + "\n";
}
