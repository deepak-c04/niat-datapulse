const TOKEN = /\s+|'(?:''|[^'])*'|[a-z_][a-z0-9_]*|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?|>=|<=|<>|!=|[=<>(),*]/iy;
const ALIASES = new Set(["value", "group_label", "row_count"]);
const AGGREGATES = new Set(["COUNT", "SUM", "AVG", "MIN", "MAX"]);
const ROW_LIMIT = 20;
const GROUP_LIMIT = 15;

function tokenize(sql) {
  if (typeof sql !== "string" || sql.length < 6 || sql.length > 2000) throw new Error("The SQL query must be 6 to 2,000 characters.");
  const tokens = [];
  let index = 0;
  while (index < sql.length) {
    TOKEN.lastIndex = index;
    const match = TOKEN.exec(sql);
    if (!match) throw new Error("The SQL contains a token outside the safe query grammar.");
    index = TOKEN.lastIndex;
    if (!/^\s+$/.test(match[0])) tokens.push(match[0]);
  }
  return tokens;
}

function isIdentifier(value) {
  return /^[a-z_][a-z0-9_]*$/i.test(value || "");
}

function unquoteString(value) {
  return value.slice(1, -1).replaceAll("''", "'");
}

function parseLiteral(token, column) {
  if (/^'.*'$/.test(token)) {
    let value = unquoteString(token);
    if (column.type === "number") throw new Error("A numeric filter needs a numeric literal.");
    if (column.type === "boolean") {
      if (!/^(true|false|yes|no)$/i.test(value)) throw new Error("A boolean filter needs true or false.");
      value = /^(true|yes)$/i.test(value);
    }
    if (column.type === "date" && !/^\d{4}-\d{2}(?:-\d{2})?$/.test(value)) throw new Error("A date filter must use YYYY-MM or YYYY-MM-DD.");
    return { value, sql: token };
  }
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(token)) {
    if (column.type !== "number") throw new Error("A non-numeric filter needs a quoted value.");
    const value = Number(token);
    if (!Number.isFinite(value)) throw new Error("A numeric filter must be finite.");
    return { value, sql: token };
  }
  if (/^(true|false)$/i.test(token)) {
    if (column.type !== "boolean") throw new Error("Boolean literals only apply to boolean columns.");
    return { value: /^true$/i.test(token), sql: token.toUpperCase() };
  }
  throw new Error("Filters must compare a column with a literal value.");
}

export function validateSql(sql, columns) {
  if (!Array.isArray(columns) || columns.length < 1 || columns.length > 40) throw new Error("The uploaded schema is invalid.");
  const byId = new Map(columns.map((column, index) => {
    if (!column || column.id !== `c${index}` || !["number", "date", "boolean", "text"].includes(column.type)) throw new Error("The uploaded schema is invalid.");
    return [column.id, column];
  }));
  const tokens = tokenize(sql);
  let cursor = 0;
  const peek = () => tokens[cursor] || "";
  const pop = () => tokens[cursor++] || "";
  const keyword = value => peek().toUpperCase() === value;
  const accept = value => keyword(value) ? (cursor += 1, true) : false;
  const expect = value => { if (!accept(value)) throw new Error(`Expected ${value} in the SQL query.`); };
  const identifier = () => {
    const value = pop();
    if (!isIdentifier(value)) throw new Error("Expected a SQL identifier.");
    return value.toLowerCase();
  };
  const column = () => {
    const id = identifier();
    const found = byId.get(id);
    if (!found) throw new Error(`Unknown column: ${id}.`);
    return found;
  };
  const sourceColumn = () => {
    const found = column();
    return { type: "column", columnId: found.id, column: found, label: found.name };
  };

  expect("SELECT");
  const projections = [];
  if (accept("*")) {
    projections.push({ type: "all", label: "All columns" });
  } else {
    do {
      let projection;
      const name = peek().toUpperCase();
      if (AGGREGATES.has(name) && tokens[cursor + 1] === "(") {
        pop();
        expect("(");
        if (name === "COUNT" && accept("*")) {
          expect(")");
          projection = { type: "aggregate", metric: "count", columnId: null, label: "Count" };
        } else {
          const target = column();
          expect(")");
          if (name !== "COUNT" && target.type !== "number") throw new Error(`${name} requires a numeric column.`);
          projection = { type: "aggregate", metric: name.toLowerCase(), columnId: target.id, column: target, label: `${name.toLowerCase()} ${target.name}` };
        }
      } else {
        projection = sourceColumn();
      }
      if (accept("AS")) {
        const alias = identifier();
        if (!ALIASES.has(alias)) throw new Error("Use only the safe aliases value, group_label, or row_count.");
        projection.alias = alias;
      }
      projections.push(projection);
      if (projections.length > 3) throw new Error("Select at most three columns or calculations.");
    } while (accept(","));
  }
  expect("FROM");
  if (identifier() !== "uploaded_data") throw new Error("The only available table is uploaded_data.");

  const filters = [];
  if (accept("WHERE")) {
    do {
      const target = column();
      const op = pop().toUpperCase();
      if (op === "IS") {
        const negated = accept("NOT");
        expect("NULL");
        filters.push({ columnId: target.id, op: negated ? "IS NOT NULL" : "IS NULL", value: null });
      } else if (op === "IN") {
        expect("(");
        const values = [];
        do {
          values.push(parseLiteral(pop(), target));
          if (values.length > 20) throw new Error("An IN filter may contain at most 20 values.");
        } while (accept(","));
        expect(")");
        if (!values.length) throw new Error("An IN filter needs at least one value.");
        filters.push({ columnId: target.id, op: "IN", value: values.map(value => value.value) });
      } else {
        if (!["=", "!=", "<>", "<", "<=", ">", ">="].includes(op) && !(op === "LIKE" && target.type === "text")) {
          throw new Error("Use a simple comparison, LIKE, IN, or IS NULL filter.");
        }
        const literal = parseLiteral(pop(), target);
        filters.push({ columnId: target.id, op, value: literal.value });
      }
      if (filters.length > 3) throw new Error("Use at most three AND filters.");
    } while (accept("AND"));
  }

  let groupBy = null;
  if (accept("GROUP")) {
    expect("BY");
    groupBy = column();
  }
  let orderBy = null;
  if (accept("ORDER")) {
    expect("BY");
    orderBy = { name: identifier(), direction: "ASC" };
    if (accept("ASC")) orderBy.direction = "ASC";
    else if (accept("DESC")) orderBy.direction = "DESC";
  }
  let limit = null;
  if (accept("LIMIT")) {
    const value = pop();
    if (!/^\d+$/.test(value)) throw new Error("LIMIT must be a whole number.");
    limit = Number(value);
  }
  if (cursor !== tokens.length) throw new Error("Only one read-only SELECT query is allowed.");

  const hasAll = projections.some(projection => projection.type === "all");
  const selectedColumns = projections.filter(projection => projection.type === "column");
  const aggregates = projections.filter(projection => projection.type === "aggregate");
  if (hasAll && (projections.length !== 1 || groupBy)) throw new Error("SELECT * is allowed only for a simple row query.");
  let kind;
  if (groupBy) {
    if (selectedColumns.length !== 1 || selectedColumns[0].columnId !== groupBy.id || aggregates.length !== 2 || aggregates[0].metric === "count" || aggregates[1].metric !== "count" || aggregates[1].columnId !== null) {
      throw new Error("Grouped queries must select one grouping column, one numeric aggregate, and COUNT(*).");
    }
    if (projections.some((projection, index) => index === 0 && projection.alias !== "group_label" || index === 1 && projection.alias !== "value" || index === 2 && projection.alias !== "row_count")) {
      throw new Error("Grouped queries must use group_label, value, and row_count aliases in that order.");
    }
    if (limit === null || limit < 1 || limit > GROUP_LIMIT) throw new Error(`Grouped queries need LIMIT 1 to ${GROUP_LIMIT}.`);
    if (orderBy && !["value", "group_label", "row_count"].includes(orderBy.name)) throw new Error("Order grouped results by value, group_label, or row_count.");
    kind = "group";
  } else if (aggregates.length) {
    const isCount = aggregates.length === 1 && aggregates[0].metric === "count" && aggregates[0].columnId === null;
    const isMeasureWithCount = aggregates.length === 2 && aggregates[0].metric !== "count" && aggregates[1].metric === "count" && aggregates[1].columnId === null && aggregates[0].alias === "value" && aggregates[1].alias === "row_count";
    if ((!isCount && !isMeasureWithCount) || selectedColumns.length || projections.length !== aggregates.length || hasAll || limit !== null) throw new Error("An aggregate query must return one calculation and its matching row count.");
    if (isCount && aggregates[0].alias !== "value") throw new Error("A count query must use the value alias.");
    if (orderBy) throw new Error("An aggregate query has no row ordering.");
    kind = isCount ? "count" : "aggregate";
  } else {
    if (projections.some(projection => projection.type !== "column") && !hasAll) throw new Error("A row query may select only uploaded columns.");
    if (orderBy && !selectedColumns.some(projection => projection.columnId === orderBy.name)) throw new Error("Order rows by a selected column.");
    if (limit === null || limit < 1 || limit > ROW_LIMIT) throw new Error(`Row queries need LIMIT 1 to ${ROW_LIMIT}.`);
    kind = "rows";
  }
  if (filters.length && !filters.every(filter => byId.has(filter.columnId))) throw new Error("A filter refers to a column outside the uploaded schema.");
  const parameters = [];
  const select = projections.map(projection => {
    if (projection.type === "all") return "*";
    if (projection.type === "column") return projection.columnId + (projection.alias ? ` AS ${projection.alias}` : "");
    const expression = projection.columnId === null ? "COUNT(*)" : `${projection.metric.toUpperCase()}(${projection.columnId})`;
    return expression + (projection.alias ? ` AS ${projection.alias}` : "");
  }).join(", ");
  const parts = [`SELECT ${select} FROM uploaded_data`];
  if (filters.length) {
    const conditions = filters.map(filter => {
      const id = filter.columnId;
      if (filter.op === "IS NULL" || filter.op === "IS NOT NULL") return `${id} ${filter.op}`;
      if (filter.op === "IN") {
        parameters.push(...filter.value);
        return `${id} IN (${filter.value.map(() => "?").join(", ")})`;
      }
      parameters.push(filter.value);
      return `${id} ${filter.op === "!=" ? "<>" : filter.op} ?`;
    });
    parts.push(`WHERE ${conditions.join(" AND ")}`);
  }
  if (groupBy) parts.push(`GROUP BY ${groupBy.id}`);
  const stableOrderBy = [];
  if (kind === "group") {
    stableOrderBy.push(orderBy || { name: "value", direction: "DESC" });
    if (!stableOrderBy.some(item => item.name === "group_label")) stableOrderBy.push({ name: "group_label", direction: "ASC" });
  } else if (kind === "rows") {
    const selectedIds = hasAll ? [...byId.keys()] : selectedColumns.map(projection => projection.columnId);
    if (orderBy) stableOrderBy.push(orderBy);
    for (const id of selectedIds) if (!stableOrderBy.some(item => item.name === id)) stableOrderBy.push({ name: id, direction: "ASC" });
  }
  if (stableOrderBy.length) parts.push(`ORDER BY ${stableOrderBy.map(item => `${item.name} ${item.direction}`).join(", ")}`);
  if (limit !== null) parts.push(`LIMIT ${limit}`);
  return { kind, sql: parts.join(" "), parameters, projections, filters, groupById: groupBy?.id || null, orderBy, stableOrderBy, limit, totalRowsSource: "profile" };
}

export function escapeCsvCell(value) {
  const text = String(value ?? "");
  return `"${text.replaceAll('"', '""')}"`;
}

export function toDuckDbCsv(dataset) {
  const header = dataset.columns.map(column => column.id).join(",");
  const rows = dataset.rows.map(row => row.map(escapeCsvCell).join(","));
  return [header, ...rows].join("\n");
}

export function summarizeQueryResult(query, values, columns, totalRows) {
  if (!Array.isArray(values)) throw new Error("DuckDB returned an invalid result table.");
  if (query.kind === "rows") {
    const headers = query.projections[0]?.type === "all"
      ? columns.map(column => column.name)
      : query.projections.map(projection => projection.column.name);
    const expected = headers.length;
    const rows = values.map(row => {
      if (!Array.isArray(row) || row.length !== expected) throw new Error("DuckDB returned an invalid row shape.");
      return row.map(value => value == null ? "" : String(value));
    });
    return { kind: "rows", totalRows, shownRows: rows.length, truncated: rows.length >= query.limit, headers, rows };
  }
  const numeric = value => {
    if (value === null) return null;
    const outputShape = { valueType: typeof value, valueTag: Object.prototype.toString.call(value) };
    let scalar = value;
    if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
      const decimal = typeof value.toString === "function" ? value.toString().trim() : "";
      if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(decimal)) {
        const error = new Error("DuckDB returned a non-numeric aggregate result.");
        error.duckDbOutputShape = {
          ...outputShape,
          viewLength: value.length,
          viewByteLength: value.byteLength,
          decimalText: decimal ? "non_numeric" : "unavailable"
        };
        throw error;
      }
      scalar = decimal;
    }
    if (typeof scalar === "number" || typeof scalar === "bigint") {
      const result = Number(scalar);
      if (Number.isFinite(result)) return result;
    }
    const decimalText = typeof scalar === "string"
      ? scalar.trim()
      : scalar && typeof scalar === "object" && typeof scalar.toString === "function"
        ? scalar.toString().trim()
        : "";
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(decimalText)) {
      const result = Number(decimalText);
      if (Number.isFinite(result)) return result;
    }
    const error = new Error("DuckDB returned a non-numeric aggregate result.");
    error.duckDbOutputShape = {
      ...outputShape,
      decimalText: decimalText ? (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(decimalText) ? "finite_number" : "non_numeric") : "unavailable"
    };
    throw error;
  };
  if (query.kind === "count") {
    if (values.length !== 1 || values[0].length !== 1) throw new Error("DuckDB returned an invalid count result.");
    const value = numeric(values[0][0]);
    if (!Number.isInteger(value)) throw new Error("DuckDB returned an invalid row count.");
    return { kind: "count", totalRows, matchedRows: value, value };
  }
  if (query.kind === "aggregate") {
    if (values.length !== 1 || values[0].length !== 2) throw new Error("DuckDB returned an invalid aggregate result.");
    const value = numeric(values[0][0]);
    const matchedRows = numeric(values[0][1]);
    if (!Number.isInteger(matchedRows) || matchedRows < 0 || matchedRows > totalRows) throw new Error("DuckDB returned an invalid matched row count.");
    const measure = query.projections[0];
    return { kind: "aggregate", totalRows, matchedRows, metric: measure.metric, column: measure.column?.name || null, value };
  }
  if (query.kind === "group") {
    const groups = values.map(row => {
      if (!Array.isArray(row) || row.length !== 3 || !(row[0] === null || ["string", "number", "bigint"].includes(typeof row[0]))) throw new Error("DuckDB returned an invalid grouped row.");
      const rows = numeric(row[2]);
      if (!Number.isInteger(rows) || rows < 0) throw new Error("DuckDB returned an invalid group count.");
      return { label: row[0] == null || row[0] === "" ? "(blank)" : String(row[0]), value: numeric(row[1]), rows };
    });
    const matchedRows = groups.reduce((sum, group) => sum + group.rows, 0);
    if (matchedRows > totalRows) throw new Error("DuckDB returned an invalid grouped row count.");
    return { kind: "group", totalRows, matchedRows, metric: query.projections[1].metric, column: query.projections[1].column?.name || null, groupBy: columns.find(column => column.id === query.groupById), results: groups, totalGroups: groups.length };
  }
  throw new Error("DuckDB returned an unsupported result shape.");
}

export function buildExplanation(result) {
  if (result.kind === "clarify") return result.reason;
  if (result.kind === "unsupported") return result.reason;
  if (result.kind === "rows") return `Showing ${result.shownRows} row preview${result.shownRows === 1 ? "" : "s"} from ${result.totalRows} source rows; only the first ${result.shownRows} matching rows are displayed.`;
  if (result.kind === "count") return `${result.value} of ${result.totalRows} rows match the validated query.`;
  if (result.kind === "aggregate") return `${result.metric.toUpperCase()} for ${result.column || "the selected values"} across ${result.matchedRows} matching rows: ${result.value ?? "no numeric values"}.`;
  if (!result.results.length) return `No groups matched across ${result.totalRows} source rows.`;
  const leader = result.results[0];
  return `${leader.label} has the highest ${result.metric} of ${result.column} across ${result.matchedRows} matching rows; ${result.results.length} groups are shown.`;
}
