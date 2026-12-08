const NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

function parseNumber(value) {
  const text = String(value ?? "").trim().replaceAll(",", "");
  if (!text || !NUMBER_RE.test(text)) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

function inferType(values) {
  const present = values.map(value => String(value ?? "").trim()).filter(Boolean);
  if (!present.length) return "text";
  const ratio = predicate => present.filter(predicate).length / present.length;
  if (ratio(value => parseNumber(value) !== null) >= 0.85) return "number";
  if (ratio(value => /^(true|false|yes|no)$/i.test(value)) >= 0.85) return "boolean";
  if (ratio(value => /^\d{4}-\d{2}(?:-\d{2})?$/.test(value) && !Number.isNaN(Date.parse(value))) >= 0.85) return "date";
  return "text";
}

export function parseCsv(input) {
  if (typeof input !== "string") throw new TypeError("Choose a text CSV file.");
  const text = input.replace(/^\uFEFF/, "");
  if (!text.trim()) throw new Error("The CSV file is empty.");
  const records = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { cell += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell.length === 0) quoted = true;
    else if (char === ",") { row.push(cell); cell = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(cell);
      if (row.some(value => value.trim() !== "")) records.push(row);
      row = [];
      cell = "";
      if (records.length > 25001) throw new Error("This MVP supports up to 25,000 data rows.");
    } else cell += char;
  }
  if (quoted) throw new Error("A quoted CSV value is not closed.");
  row.push(cell);
  if (row.some(value => value.trim() !== "")) records.push(row);
  if (records.length < 2) throw new Error("Add a header and at least one data row.");
  const rawHeaders = records[0];
  if (rawHeaders.length > 40) throw new Error("This MVP supports up to 40 columns.");
  const seen = new Map();
  const names = rawHeaders.map((raw, index) => {
    const base = raw.trim() || `Column ${index + 1}`;
    const key = base.toLocaleLowerCase();
    const occurrence = (seen.get(key) || 0) + 1;
    seen.set(key, occurrence);
    return occurrence === 1 ? base : `${base} (${occurrence})`;
  });
  const width = names.length;
  const rows = records.slice(1).map((values, rowIndex) => {
    if (values.length > width) throw new Error(`Row ${rowIndex + 2} has ${values.length} values; the header has ${width} columns.`);
    return Array.from({ length: width }, (_, columnIndex) => values[columnIndex] ?? "");
  });
  const columns = names.map((name, index) => ({ id: `c${index}`, index, name, type: inferType(rows.map(values => values[index])) }));
  return { columns, rows };
}

export function profileCsv(dataset) {
  const { columns, rows } = dataset;
  const missing = rows.reduce((total, values) => total + values.filter(value => String(value ?? "").trim() === "").length, 0);
  const duplicateRows = new Set(rows.map(values => JSON.stringify(values))).size;
  return {
    rowCount: rows.length,
    columnCount: columns.length,
    missingCells: missing,
    duplicateRows: rows.length - duplicateRows,
    columns: columns.map(column => {
      const values = rows.map(row => String(row[column.index] ?? "").trim());
      return { ...column, missing: values.filter(value => value === "").length, unique: new Set(values.filter(Boolean)).size };
    })
  };
}
