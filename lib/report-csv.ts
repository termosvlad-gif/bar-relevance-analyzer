// Produce a complete CSV, even when the selected report zone has no rows.
export const TERM_CSV_COLUMNS = ["Лемма", "Словоформы", "Зона", "Входит в ключ", "Документы", "У нас", "Ориентир", "Q25", "Q75", "Важность", "Действие"] as const;
export const NGRAM_CSV_COLUMNS = ["Фраза", "Варианты", "Вложенные фразы", "Зона", "Попадание в ключ", "Документы", "У нас", "Ориентир", "Q25", "Q75", "Важность", "Действие"] as const;

export function reportCsv(columns: readonly string[], rows: ReadonlyArray<Record<string, unknown>>): string {
  const escape = (value: unknown) => '"' + String(value ?? "").replaceAll('"', '""') + '"';
  return "\ufeff" + [columns.map(escape).join(";"), ...rows.map(row => columns.map(key => escape(row[key])).join(";"))].join("\r\n");
}
