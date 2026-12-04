// Produce a complete CSV, even when the selected report zone has no rows.
export const TERM_CSV_COLUMNS = ["Лемма", "Словоформы", "Зона", "Входит в ключ", "Документы", "У нас", "Ориентир", "Q25", "Q75", "Важность", "Действие"] as const;
export const NGRAM_CSV_COLUMNS = ["Фраза", "Варианты", "Вложенные фразы", "Зона", "Попадание в ключ", "Документы", "У нас", "Ориентир", "Q25", "Q75", "Важность", "Действие"] as const;

export function reportCsv(columns: readonly string[], rows: ReadonlyArray<Record<string, unknown>>, spreadsheetSafe = false): string {
  const escape = (value: unknown) => {
    let text = String(value ?? "");
    // Quoting alone does not stop formula evaluation in spreadsheet software.
    if (spreadsheetSafe && typeof value === "string") {
      let offset = 0;
      while (offset < text.length && (text.charCodeAt(offset) <= 31 || /\s/u.test(text[offset]))) offset++;
      if (/[=+\-@＝＋－＠]/u.test(text[offset] ?? "") || /^[\t\r\n]/u.test(text)) text = "'" + text;
    }
    return '"' + text.replaceAll('"', '""') + '"';
  };
  return "\ufeff" + [columns.map(escape).join(";"), ...rows.map(row => columns.map(key => escape(row[key])).join(";"))].join("\r\n");
}
