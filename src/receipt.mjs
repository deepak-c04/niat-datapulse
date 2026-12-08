import { profileCsv } from "./analysis.mjs";
import { validateSql } from "./sql.mjs";

export const RECEIPT_FORMAT = "datapulse.analysis-receipt.v1";
export const DUCKDB_WASM_RELEASE = "1.11.0";

const COLUMN_TYPES = new Set(["number", "date", "boolean", "text"]);
const AGGREGATES = new Set(["count", "sum", "avg", "min", "max"]);
const ALIASES = new Set(["value", "group_label", "row_count"]);
const FILTER_OPERATORS = new Set(["=", "!=", "<>", "<", "<=", ">", ">=", "LIKE", "IN", "IS NULL", "IS NOT NULL"]);

function plainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

export function stableJson(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Receipt numbers must be finite.");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (plainObject(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  throw new TypeError("The receipt contains a value outside its canonical JSON format.");
}

async function sha256(text, cryptoImpl = globalThis.crypto) {
  if (!cryptoImpl?.subtle || typeof cryptoImpl.subtle.digest !== "function") throw new Error("Web Crypto SHA-256 is unavailable; no receipt was created.");
  const bytes = new TextEncoder().encode(text);
  const digest = new Uint8Array(await cryptoImpl.subtle.digest("SHA-256", bytes));
  return `sha256:${Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("")}`;
}

function validateDataset(dataset) {
  if (!plainObject(dataset) || !Array.isArray(dataset.columns) || !Array.isArray(dataset.rows)
    || dataset.columns.length < 1 || dataset.columns.length > 40 || dataset.rows.length > 25_000) {
    throw new Error("The receipt dataset is outside the supported CSV bounds.");
  }
  for (const [index, column] of dataset.columns.entries()) {
    if (!plainObject(column) || column.id !== `c${index}` || column.index !== index
      || typeof column.name !== "string" || !COLUMN_TYPES.has(column.type)) {
      throw new Error("The receipt schema is invalid.");
    }
  }
  if (dataset.rows.some(row => !Array.isArray(row) || row.length !== dataset.columns.length || row.some(cell => typeof cell !== "string"))) {
    throw new Error("The receipt rows are invalid.");
  }
}

function sanitizedProfile(profile) {
  if (!plainObject(profile) || !Array.isArray(profile.columns)) throw new Error("The CSV profile is invalid.");
  const clean = {
    rowCount: profile.rowCount,
    columnCount: profile.columnCount,
    missingCells: profile.missingCells,
    duplicateRows: profile.duplicateRows,
    columns: profile.columns.map(column => ({
      id: column.id,
      type: column.type,
      missing: column.missing,
      unique: column.unique
    }))
  };
  const counts = [clean.rowCount, clean.columnCount, clean.missingCells, clean.duplicateRows, ...clean.columns.flatMap(column => [column.missing, column.unique])];
  if (counts.some(value => !Number.isInteger(value) || value < 0)) throw new Error("The CSV profile counts are invalid.");
  return clean;
}

function dataForFingerprint(dataset) {
  return {
    columns: dataset.columns.map(({ id, index, name, type }) => ({ id, index, name, type })),
    rows: dataset.rows
  };
}

export async function fingerprintDataset(dataset, cryptoImpl = globalThis.crypto) {
  validateDataset(dataset);
  return sha256(stableJson(dataForFingerprint(dataset)), cryptoImpl);
}

function queryProjection(projection) {
  if (projection.type === "all") return { type: "all" };
  if (projection.type === "column") return {
    type: "column", columnId: projection.columnId, alias: projection.alias || null
  };
  if (projection.type === "aggregate") return {
    type: "aggregate", metric: projection.metric, columnId: projection.columnId, alias: projection.alias || null
  };
  throw new Error("The validated query has an unsupported projection.");
}

function planFromQuery(query) {
  if (!plainObject(query) || !Array.isArray(query.projections) || !Array.isArray(query.filters) || !Array.isArray(query.parameters)) {
    throw new Error("The validated query plan is malformed.");
  }
  let parameterIndex = 0;
  const filters = query.filters.map(filter => {
    if (!plainObject(filter) || !FILTER_OPERATORS.has(filter.op)) throw new Error("The validated query filter is malformed.");
    let parameterIndices = [];
    if (filter.op === "IN") {
      if (!Array.isArray(filter.value) || filter.value.length < 1) throw new Error("The validated IN filter is malformed.");
      parameterIndices = filter.value.map(() => parameterIndex++);
    } else if (filter.op !== "IS NULL" && filter.op !== "IS NOT NULL") {
      parameterIndices = [parameterIndex++];
    }
    return { columnId: filter.columnId, op: filter.op, parameterIndices };
  });
  if (parameterIndex !== query.parameters.length) throw new Error("The validated query parameters do not match its filters.");
  return {
    kind: query.kind,
    canonicalSql: query.sql,
    parameters: query.parameters,
    projections: query.projections.map(queryProjection),
    filters,
    groupById: query.groupById,
    orderBy: query.orderBy ? { name: query.orderBy.name, direction: query.orderBy.direction } : null,
    ordering: query.stableOrderBy,
    limit: query.limit
  };
}

function selectedColumns(plan, columns) {
  const result = [];
  for (const projection of plan.projections) {
    if (projection.type === "all") {
      for (const column of columns) result.push({ id: column.id, type: column.type, role: "output", alias: null });
    } else if (projection.type === "column") {
      const column = columns.find(item => item.id === projection.columnId);
      result.push({ id: column.id, type: column.type, role: projection.columnId === plan.groupById ? "group" : "output", alias: projection.alias });
    } else if (projection.columnId) {
      const column = columns.find(item => item.id === projection.columnId);
      result.push({ id: column.id, type: column.type, role: "measure", metric: projection.metric, alias: projection.alias });
    } else {
      result.push({ id: null, type: "integer", role: "row-count", metric: "count", alias: projection.alias });
    }
  }
  return result;
}

function assertResultBasics(query, result, rowCount) {
  if (!plainObject(result) || result.kind !== query.kind || result.totalRows !== rowCount) throw new Error("The computed result does not match the validated query and dataset.");
}

async function receiptResult(query, result, dataset, cryptoImpl) {
  assertResultBasics(query, result, dataset.rows.length);
  if (query.kind === "rows") {
    if (!Array.isArray(result.rows) || result.rows.length !== result.shownRows || result.rows.length > query.limit
      || result.rows.some(row => !Array.isArray(row) || row.some(value => typeof value !== "string"))) {
      throw new Error("The row preview result is malformed.");
    }
    const outputColumnIds = query.projections[0]?.type === "all"
      ? dataset.columns.map(column => column.id)
      : query.projections.map(projection => projection.columnId);
    if (result.rows.some(row => row.length !== outputColumnIds.length)) throw new Error("The row preview shape does not match the selected columns.");
    const resultFingerprint = await sha256(stableJson(result.rows), cryptoImpl);
    return {
      kind: "rows", totalRows: result.totalRows, shownRows: result.shownRows,
      truncated: Boolean(result.truncated), outputColumnIds, resultFingerprint,
      retainedPreviewRows: 0
    };
  }
  if (query.kind === "count") {
    if (!Number.isInteger(result.value) || result.value < 0 || result.value > dataset.rows.length || result.matchedRows !== result.value) throw new Error("The count result is malformed.");
    const computed = { kind: "count", totalRows: result.totalRows, matchedRows: result.matchedRows, value: result.value };
    return { ...computed, resultFingerprint: await sha256(stableJson(computed), cryptoImpl) };
  }
  if (query.kind === "aggregate") {
    if (!(result.value === null || (typeof result.value === "number" && Number.isFinite(result.value)))
      || !Number.isInteger(result.matchedRows) || result.matchedRows < 0 || result.matchedRows > dataset.rows.length) {
      throw new Error("The aggregate result is malformed.");
    }
    const measure = query.projections.find(projection => projection.type === "aggregate" && projection.metric !== "count");
    const computed = {
      kind: "aggregate", totalRows: result.totalRows, matchedRows: result.matchedRows,
      metric: measure.metric, columnId: measure.columnId, value: result.value
    };
    return { ...computed, resultFingerprint: await sha256(stableJson(computed), cryptoImpl) };
  }
  if (query.kind === "group") {
    if (!Array.isArray(result.results) || result.results.length > 15) throw new Error("The grouped result is malformed.");
    const groupBy = query.groupById;
    const measure = query.projections.find(projection => projection.type === "aggregate" && projection.metric !== "count");
    const rawGroups = [];
    for (const item of result.results) {
      if (!plainObject(item) || typeof item.label !== "string" || !(item.value === null || (typeof item.value === "number" && Number.isFinite(item.value)))
        || !Number.isInteger(item.rows) || item.rows < 0) throw new Error("The grouped result contains an invalid row.");
      rawGroups.push(item);
    }
    const compare = (left, right) => left < right ? -1 : left > right ? 1 : 0;
    rawGroups.sort((left, right) => {
      for (const order of query.stableOrderBy || []) {
        const leftValue = order.name === "group_label" ? left.label : order.name === "row_count" ? left.rows : left.value;
        const rightValue = order.name === "group_label" ? right.label : order.name === "row_count" ? right.rows : right.value;
        const primary = leftValue === null ? (rightValue === null ? 0 : 1) : rightValue === null ? -1 : compare(leftValue, rightValue);
        if (primary) return order.direction === "DESC" ? -primary : primary;
      }
      return compare(left.label, right.label);
    });
    const groups = [];
    for (const item of rawGroups) groups.push({ keyFingerprint: await sha256(item.label, cryptoImpl), value: item.value, rows: item.rows });
    const computed = {
      kind: "group", totalRows: result.totalRows, matchedRows: result.matchedRows,
      metric: measure.metric, columnId: measure.columnId, groupById: groupBy, groups
    };
    if (!Number.isInteger(computed.matchedRows) || computed.matchedRows < 0 || computed.matchedRows > dataset.rows.length
      || groups.reduce((sum, group) => sum + group.rows, 0) !== computed.matchedRows) throw new Error("The grouped result counts are inconsistent.");
    return { ...computed, resultFingerprint: await sha256(stableJson(computed), cryptoImpl) };
  }
  throw new Error("The computed result kind is not supported by receipts.");
}

export async function createAnalysisReceipt({ dataset, profile, planSql, query, result, cryptoImpl = globalThis.crypto }) {
  validateDataset(dataset);
  if (typeof planSql !== "string") throw new Error("The original planner SQL is required for receipt validation.");
  const validated = validateSql(planSql, dataset.columns);
  if (!plainObject(query) || validated.kind !== query.kind || validated.sql !== query.sql
    || stableJson(validated.parameters) !== stableJson(query.parameters)) {
    throw new Error("The receipt plan does not match the locally validated SQL.");
  }
  const cleanProfile = sanitizedProfile(profile);
  const recomputedProfile = sanitizedProfile(profileCsv(dataset));
  if (stableJson(cleanProfile) !== stableJson(recomputedProfile)) throw new Error("The supplied data profile does not match the CSV.");
  const plan = planFromQuery(validated);
  const resultSummary = await receiptResult(validated, result, dataset, cryptoImpl);
  const base = {
    format: RECEIPT_FORMAT,
    engine: { name: "DuckDB-WASM", packageVersion: DUCKDB_WASM_RELEASE },
    dataset: {
      fingerprint: await fingerprintDataset(dataset, cryptoImpl),
      rowCount: cleanProfile.rowCount,
      columnCount: cleanProfile.columnCount
    },
    schemaProfile: cleanProfile,
    plan,
    selectedColumns: selectedColumns(plan, dataset.columns),
    result: resultSummary
  };
  return { ...base, receiptFingerprint: await sha256(stableJson(base), cryptoImpl) };
}

export function serializeAnalysisReceipt(receipt) {
  return `${JSON.stringify(receipt, null, 2)}\n`;
}

function exactKeys(value, keys) {
  return plainObject(value) && Object.keys(value).sort().join(",") === [...keys].sort().join(",");
}

function quoteLiteral(value, column) {
  if (column.type === "number" && typeof value === "number" && Number.isFinite(value)) return String(value);
  if (column.type === "boolean" && typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (["text", "date", "boolean"].includes(column.type) && typeof value === "string") return `'${value.replaceAll("'", "''")}'`;
  throw new Error("The receipt has a filter value that does not match the source column type.");
}

function sourceSqlFromPlan(plan, columns) {
  const planKeys = ["kind", "canonicalSql", "parameters", "projections", "filters", "groupById", "orderBy", "ordering", "limit"];
  if (!exactKeys(plan, planKeys) || !Array.isArray(plan.parameters) || plan.parameters.length > 60
    || !Array.isArray(plan.projections) || plan.projections.length < 1 || plan.projections.length > 3
    || !Array.isArray(plan.filters) || plan.filters.length > 3) throw new Error("The receipt query plan has an unsupported shape.");
  if (plan.parameters.some(value => !(value === null || typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))))) {
    throw new Error("The receipt contains a non-scalar query parameter.");
  }
  const projectionSql = plan.projections.map(projection => {
    if (!plainObject(projection)) throw new Error("The receipt projection is invalid.");
    if (projection.type === "all" && exactKeys(projection, ["type"])) return "*";
    if (projection.type === "column" && exactKeys(projection, ["type", "columnId", "alias"])) {
      const column = columns.find(item => item.id === projection.columnId);
      if (!column || !(projection.alias === null || ALIASES.has(projection.alias))) throw new Error("The receipt refers to an invalid selected column.");
      return `${column.id}${projection.alias ? ` AS ${projection.alias}` : ""}`;
    }
    if (projection.type === "aggregate" && exactKeys(projection, ["type", "metric", "columnId", "alias"])) {
      if (!AGGREGATES.has(projection.metric) || !(projection.alias === null || ALIASES.has(projection.alias))) throw new Error("The receipt aggregate is invalid.");
      const column = projection.columnId === null ? null : columns.find(item => item.id === projection.columnId);
      if (projection.columnId !== null && !column) throw new Error("The receipt aggregate refers to an invalid column.");
      if (projection.metric === "count" && !column) {
        const sql = "COUNT(*)";
        return projection.alias ? `${sql} AS ${projection.alias}` : sql;
      }
      if (!column) throw new Error("Only COUNT(*) may omit its column.");
      const sql = `${projection.metric.toUpperCase()}(${column.id})`;
      return projection.alias ? `${sql} AS ${projection.alias}` : sql;
    }
    throw new Error("The receipt projection is unsupported.");
  }).join(", ");
  const parameterIndexes = [];
  const filters = plan.filters.map(filter => {
    if (!exactKeys(filter, ["columnId", "op", "parameterIndices"]) || !FILTER_OPERATORS.has(filter.op) || !Array.isArray(filter.parameterIndices)) {
      throw new Error("The receipt filter is malformed.");
    }
    const column = columns.find(item => item.id === filter.columnId);
    if (!column) throw new Error("The receipt filter refers to an invalid column.");
    if (filter.op === "IS NULL" || filter.op === "IS NOT NULL") {
      if (filter.parameterIndices.length) throw new Error("A NULL check cannot have parameters.");
      return `${column.id} ${filter.op}`;
    }
    if (filter.op === "IN") {
      if (filter.parameterIndices.length < 1 || filter.parameterIndices.length > 20) throw new Error("The receipt IN filter is outside the safe bounds.");
      const values = filter.parameterIndices.map(index => {
        if (!Number.isInteger(index) || index < 0 || index >= plan.parameters.length) throw new Error("The receipt parameter reference is invalid.");
        parameterIndexes.push(index);
        return quoteLiteral(plan.parameters[index], column);
      });
      return `${column.id} IN (${values.join(", ")})`;
    }
    if (filter.parameterIndices.length !== 1) throw new Error("A simple receipt filter needs exactly one parameter.");
    const index = filter.parameterIndices[0];
    if (!Number.isInteger(index) || index < 0 || index >= plan.parameters.length) throw new Error("The receipt parameter reference is invalid.");
    parameterIndexes.push(index);
    return `${column.id} ${filter.op} ${quoteLiteral(plan.parameters[index], column)}`;
  });
  if (parameterIndexes.length !== plan.parameters.length || parameterIndexes.some((index, position) => index !== position)) {
    throw new Error("Receipt parameters must be referenced once in query order.");
  }
  let sql = `SELECT ${projectionSql} FROM uploaded_data`;
  if (filters.length) sql += ` WHERE ${filters.join(" AND ")}`;
  if (plan.groupById !== null) {
    if (!columns.some(column => column.id === plan.groupById)) throw new Error("The receipt grouping column is invalid.");
    sql += ` GROUP BY ${plan.groupById}`;
  }
  if (plan.orderBy !== null) {
    if (!exactKeys(plan.orderBy, ["name", "direction"]) || !["ASC", "DESC"].includes(plan.orderBy.direction)) throw new Error("The receipt order is invalid.");
    sql += ` ORDER BY ${plan.orderBy.name} ${plan.orderBy.direction}`;
  }
  if (plan.limit !== null) {
    if (!Number.isInteger(plan.limit) || plan.limit < 1 || plan.limit > 20) throw new Error("The receipt row limit is invalid.");
    sql += ` LIMIT ${plan.limit}`;
  }
  return sql;
}

export function reconstructReceiptQuery(plan, columns) {
  if (!Array.isArray(columns)) throw new Error("The receipt schema is required.");
  const sourceSql = sourceSqlFromPlan(plan, columns);
  const query = validateSql(sourceSql, columns);
  if (query.kind !== plan.kind || query.sql !== plan.canonicalSql || stableJson(query.parameters) !== stableJson(plan.parameters)
    || stableJson(planFromQuery(query)) !== stableJson(plan)) {
    throw new Error("The receipt plan does not match the canonical read-only query.");
  }
  return { sourceSql, query };
}
