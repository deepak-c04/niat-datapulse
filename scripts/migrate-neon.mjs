import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createNeonClient, runNeonMigration } from "../src/neon.mjs";

const migrationPath = resolve(dirname(fileURLToPath(import.meta.url)), "../migrations/0003_vercel_neon.sql");
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  process.stderr.write("Neon migration not run: DATABASE_URL is not configured.\n");
  process.exitCode = 1;
} else {
  try {
    const client = createNeonClient(databaseUrl);
    const migration = await readFile(migrationPath, "utf8");
    const count = await runNeonMigration(client, migration);
    process.stdout.write(`Applied ${count} idempotent Neon migration statements.\n`);
  } catch {
    process.stderr.write("Neon migration failed. Check the database connection and migration status without sharing its URL.\n");
    process.exitCode = 1;
  }
}
