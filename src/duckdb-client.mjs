import * as duckdb from "@duckdb/duckdb-wasm";
import { toDuckDbCsv, summarizeQueryResult } from "./sql.mjs";

function sqlColumns(columns) {
  return columns.map(column => {
    const cast = column.type === "number"
      ? `TRY_CAST(${column.id} AS DOUBLE)`
      : column.type === "boolean"
        ? `TRY_CAST(${column.id} AS BOOLEAN)`
        : column.id;
    return `${cast} AS ${column.id}`;
  }).join(", ");
}

export async function runDuckDbQuery(dataset, query) {
  const worker = new Worker("/duckdb-browser.worker.js");
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
  let connection;
  try {
    await db.instantiate("/duckdb.wasm");
    connection = await db.connect();
    await db.registerFileText("datapulse-upload.csv", toDuckDbCsv(dataset));
    const select = sqlColumns(dataset.columns);
    await connection.query(`CREATE TEMP TABLE uploaded_data AS SELECT ${select} FROM read_csv('datapulse-upload.csv', header=true, all_varchar=true, auto_detect=true)`);
    const statement = await connection.prepare(query.sql);
    let table;
    try { table = await statement.query(...query.parameters); }
    finally { await statement.close(); }
    const headers = table.schema.fields.map(field => field.name);
    const rows = table.toArray().map(row => {
      const object = row.toJSON();
      return headers.map(header => object[header]);
    });
    const result = summarizeQueryResult(query, rows, dataset.columns, dataset.rows.length);
    result.duckDbOutputTypes = rows[0]?.map(value => ({
      kind: value === null ? "null" : typeof value,
      tag: Object.prototype.toString.call(value),
      viewLength: ArrayBuffer.isView(value) ? value.length : null,
      viewByteLength: ArrayBuffer.isView(value) ? value.byteLength : null
    })) || [];
    return result;
  } finally {
    try { if (connection) await connection.close(); } catch { /* Release what the runtime permits. */ }
    try { await db.terminate(); } catch { /* Release what the runtime permits. */ }
  }
}
