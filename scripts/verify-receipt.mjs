import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { DuckDB, NODE_RUNTIME, VoidLogger } from "@duckdb/duckdb-wasm/dist/duckdb-node-blocking";
import { webcrypto } from "node:crypto";
import { parseCsv, profileCsv } from "../src/analysis.mjs";
import { summarizeQueryResult, toDuckDbCsv } from "../src/sql.mjs";
import { createAnalysisReceipt, fingerprintDataset, reconstructReceiptQuery, stableJson } from "../src/receipt.mjs";

const MAX_CSV_BYTES = 2 * 1024 * 1024;
const MAX_RECEIPT_BYTES = 64 * 1024;
const RECEIPT_KEYS = ["format", "engine", "dataset", "schemaProfile", "plan", "selectedColumns", "result", "receiptFingerprint"];

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

async function executeWithDuckDb(dataset, query) {
  const wasmPath = fileURLToPath(import.meta.resolve("@duckdb/duckdb-wasm/dist/duckdb-next.wasm"));
  const database = await new DuckDB(new VoidLogger(), NODE_RUNTIME, wasmPath).instantiate();
  database.open({ path: ":memory:" });
  const connection = database.connect();
  try {
    database.registerFileText("datapulse-receipt.csv", toDuckDbCsv(dataset));
    const columns = dataset.columns.map(column => {
      const cast = column.type === "number"
        ? `TRY_CAST(${column.id} AS DOUBLE)`
        : column.type === "boolean"
          ? `TRY_CAST(${column.id} AS BOOLEAN)`
          : column.id;
      return `${cast} AS ${column.id}`;
    }).join(", ");
    connection.query(`CREATE TEMP TABLE uploaded_data AS SELECT ${columns} FROM read_csv('datapulse-receipt.csv', header=true, all_varchar=true, auto_detect=true)`);
    const statement = connection.prepare(query.sql);
    let table;
    try { table = statement.query(...query.parameters); }
    finally { statement.close(); }
    const headers = table.schema.fields.map(field => field.name);
    const rows = table.toArray().map(row => {
      const object = row.toJSON();
      return headers.map(header => object[header]);
    });
    return summarizeQueryResult(query, rows, dataset.columns, dataset.rows.length);
  } finally {
    connection.close();
    database.reset();
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 2) {
    fail("Usage: npm run verify:receipt -- <receipt.json> <original.csv>");
    return;
  }
  const [receiptPath, csvPath] = args;
  const [receiptInfo, csvInfo] = await Promise.all([stat(receiptPath), stat(csvPath)]);
  if (receiptInfo.size > MAX_RECEIPT_BYTES) throw new Error("The receipt is larger than 64 KB.");
  if (csvInfo.size > MAX_CSV_BYTES) throw new Error("The source CSV is larger than the 2 MB MVP limit.");
  const receipt = JSON.parse(await readFile(receiptPath, "utf8"));
  if (!receipt || Object.getPrototypeOf(receipt) !== Object.prototype
    || Object.keys(receipt).sort().join(",") !== [...RECEIPT_KEYS].sort().join(",")) {
    throw new Error("The file does not match the DataPulse receipt format.");
  }
  if (receipt.format !== "datapulse.analysis-receipt.v1" || receipt.engine?.name !== "DuckDB-WASM"
    || receipt.engine?.packageVersion !== "1.11.0") throw new Error("This verifier does not support the receipt's format or DuckDB-WASM release.");

  const dataset = parseCsv(await readFile(csvPath, "utf8"));
  const profile = profileCsv(dataset);
  const actualFingerprint = await fingerprintDataset(dataset, webcrypto);
  if (actualFingerprint !== receipt.dataset?.fingerprint) throw new Error("The CSV fingerprint does not match this receipt.");
  const { sourceSql, query } = reconstructReceiptQuery(receipt.plan, dataset.columns);
  const result = await executeWithDuckDb(dataset, query);
  const expected = await createAnalysisReceipt({
    dataset, profile, planSql: sourceSql, query, result, cryptoImpl: webcrypto
  });
  if (stableJson(expected) !== stableJson(receipt)) throw new Error("The replay result or receipt fingerprint does not match.");
  console.log(`Verified ${receipt.receiptFingerprint}`);
  console.log(`Dataset: ${dataset.rows.length} rows, ${dataset.columns.length} columns; DuckDB-WASM 1.11.0`);
  console.log("Replay completed locally: 0 model requests, 0 network requests, 0 files written.");
}

main().catch(error => fail(error.message || "Receipt verification failed."));
