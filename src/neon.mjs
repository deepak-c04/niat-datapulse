import { neon } from "@neondatabase/serverless";

const HISTORY_STATEMENTS = new Set([
  "SELECT record_json FROM analysis_history WHERE session_id = ? ORDER BY created_at DESC LIMIT 20",
  "INSERT INTO analysis_history (session_id, run_id, created_at, record_json) VALUES (?, ?, ?, ?) ON CONFLICT(session_id, run_id) DO UPDATE SET created_at = excluded.created_at, record_json = excluded.record_json",
  "DELETE FROM analysis_history WHERE session_id = ? AND run_id NOT IN (SELECT run_id FROM analysis_history WHERE session_id = ? ORDER BY created_at DESC LIMIT 20)",
  "DELETE FROM analysis_history WHERE created_at < ?",
  "DELETE FROM analysis_history WHERE session_id = ?"
]);

export const GLOBAL_REQUEST_CAPS = Object.freeze({
  api: Object.freeze({ minute: 60, day: 1000 }),
  ai: Object.freeze({ minute: 6, day: 40 })
});

const BUDGET_STATEMENT = `
WITH expired AS (
  DELETE FROM datapulse_request_buckets WHERE expires_at <= $3
)
INSERT INTO datapulse_request_buckets (scope, bucket_start, request_count, expires_at)
VALUES ($1, $2, 1, $4)
ON CONFLICT (scope, bucket_start) DO UPDATE
SET request_count = datapulse_request_buckets.request_count + 1,
    expires_at = EXCLUDED.expires_at
WHERE datapulse_request_buckets.request_count < $5
RETURNING request_count`;

export class GlobalRateLimitError extends Error {
  constructor(scope) {
    super(`The global ${scope} request cap has been reached.`);
    this.name = "GlobalRateLimitError";
    this.status = 429;
    this.code = "GLOBAL_RATE_LIMIT";
  }
}

export function createNeonClient(databaseUrl, neonFactory = neon) {
  if (typeof databaseUrl !== "string" || !/^postgres(?:ql)?:\/\//i.test(databaseUrl)) throw new Error("A valid DATABASE_URL is required.");
  return neonFactory(databaseUrl);
}

function compileHistoryStatement(sql, values) {
  if (!HISTORY_STATEMENTS.has(sql)) throw new Error("The Neon history adapter rejected an unknown statement.");
  let index = 0;
  const query = sql.replaceAll("?", () => `$${++index}`);
  if (index !== values.length) throw new Error("The Neon history adapter rejected a parameter mismatch.");
  return query;
}

export function createNeonDatabaseBinding(sqlClient) {
  if (!sqlClient || typeof sqlClient.query !== "function") throw new TypeError("A Neon query client is required.");
  return {
    prepare(sql) {
      if (!HISTORY_STATEMENTS.has(sql)) throw new Error("The Neon history adapter rejected an unknown statement.");
      return {
        bind(...values) {
          const query = compileHistoryStatement(sql, values);
          return {
            all: async () => {
              if (!sql.startsWith("SELECT ")) throw new Error("The Neon history adapter rejected a non-read query.");
              return { results: await sqlClient.query(query, values) };
            },
            run: async () => {
              if (!sql.startsWith("INSERT ") && !sql.startsWith("DELETE ")) throw new Error("The Neon history adapter rejected a non-write query.");
              const rows = await sqlClient.query(`${query} RETURNING run_id`, values);
              return { meta: { changes: Array.isArray(rows) ? rows.length : 0 } };
            }
          };
        }
      };
    }
  };
}

export async function consumeGlobalBudget(sqlClient, scope, now = Date.now()) {
  const caps = GLOBAL_REQUEST_CAPS[scope];
  if (!caps || !sqlClient || typeof sqlClient.query !== "function") throw new Error("The global request budget is unavailable.");
  for (const [unit, windowMs] of [["minute", 60_000], ["day", 86_400_000]]) {
    const bucketStart = Math.floor(now / windowMs) * windowMs;
    const expiresAt = new Date(bucketStart + windowMs).toISOString();
    const nowIso = new Date(now).toISOString();
    const rows = await sqlClient.query(BUDGET_STATEMENT, [
      `${scope}:${unit}`,
      bucketStart,
      nowIso,
      expiresAt,
      caps[unit]
    ]);
    if (!Array.isArray(rows) || rows.length !== 1) throw new GlobalRateLimitError(scope);
  }
  return true;
}

export async function runNeonMigration(sqlClient, migrationText) {
  if (!sqlClient || typeof sqlClient.query !== "function" || typeof migrationText !== "string") throw new TypeError("The migration input is invalid.");
  const statements = migrationText.split(";").map(statement => statement.trim()).filter(Boolean);
  if (!statements.length || statements.some(statement => !/^CREATE (?:TABLE|INDEX) IF NOT EXISTS /i.test(statement))) throw new Error("The Neon migration must contain only idempotent CREATE statements.");
  for (const statement of statements) await sqlClient.query(statement, []);
  return statements.length;
}

export { BUDGET_STATEMENT, HISTORY_STATEMENTS };
