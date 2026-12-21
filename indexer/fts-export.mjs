// Gera SQL idempotente para sincronizar os chunks do indexador com a tabela `chunks` (FTS5) no D1.

const sqlStr = (s) => `'${String(s ?? "").replace(/\0/g, "").replace(/'/g, "''")}'`;

export function buildFtsSql(rows) {
  const lines = ["DELETE FROM chunks;"];
  for (const r of rows) {
    const m = r.metadata ?? {};
    lines.push(
      `INSERT INTO chunks (id, path, title, folder, project, tag, text) VALUES (` +
        `${sqlStr(r.id)}, ${sqlStr(m.path)}, ${sqlStr(m.title)}, ${sqlStr(m.folder)}, ${sqlStr(m.project)}, ${sqlStr(m.tag)}, ${sqlStr(m.text)});`,
    );
  }
  return lines.join("\n") + "\n";
}
