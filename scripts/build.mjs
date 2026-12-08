import { mkdir, readFile, writeFile, copyFile, readdir, cp } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { build } from "esbuild";

const project = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = resolve(project, "src");
const dist = resolve(project, "dist");
const worker = await readFile(resolve(source, "worker.mjs"), "utf8");
const analysis = await readFile(resolve(source, "analysis.mjs"), "utf8");
const history = await readFile(resolve(source, "history.mjs"), "utf8");
const sql = await readFile(resolve(source, "sql.mjs"), "utf8");
const receipt = await readFile(resolve(source, "receipt.mjs"), "utf8");
const appSource = await readFile(resolve(source, "app.mjs"), "utf8");
const { APP_HTML } = await import(new URL("../src/ui.mjs", import.meta.url));
if (!worker.includes("__ANALYSIS_SOURCE__") || !worker.includes("__HISTORY_SOURCE__") || !worker.includes("__SQL_SOURCE__") || !worker.includes("__RECEIPT_SOURCE__") || !worker.includes("__APP_SOURCE__")) throw new Error("Worker source is missing a browser module placeholder.");
await mkdir(dist, { recursive: true });
const assets = resolve(dist, "assets");
await mkdir(assets, { recursive: true });
const builtWorker = worker.replace("__ANALYSIS_SOURCE__", JSON.stringify(analysis)).replace("__HISTORY_SOURCE__", JSON.stringify(history)).replace("__SQL_SOURCE__", JSON.stringify(sql)).replace("__RECEIPT_SOURCE__", JSON.stringify(receipt)).replace("__APP_SOURCE__", JSON.stringify(appSource));
await writeFile(resolve(dist, "worker.mjs"), builtWorker);
await copyFile(resolve(source, "analysis.mjs"), resolve(dist, "analysis.mjs"));
await copyFile(resolve(source, "history.mjs"), resolve(dist, "history.mjs"));
await copyFile(resolve(source, "sql.mjs"), resolve(dist, "sql.mjs"));
await copyFile(resolve(source, "receipt.mjs"), resolve(dist, "receipt.mjs"));
await copyFile(resolve(source, "ui.mjs"), resolve(dist, "ui.mjs"));
await writeFile(resolve(dist, "index.html"), APP_HTML);
await writeFile(resolve(dist, "app.js"), appSource);
const duckdbDist = resolve(project, "node_modules/@duckdb/duckdb-wasm/dist");
await copyFile(resolve(duckdbDist, "duckdb.wasm"), resolve(assets, "duckdb.wasm"));
await copyFile(resolve(duckdbDist, "duckdb-browser.worker.js"), resolve(assets, "duckdb-browser.worker.js"));
await copyFile(resolve(project, "THIRD_PARTY_NOTICES.md"), resolve(assets, "THIRD_PARTY_NOTICES.md"));
const licenseAssets = resolve(assets, "licenses");
const thirdPartyLicenses = resolve(project, "licenses/third-party");
await mkdir(licenseAssets, { recursive: true });
await copyFile(resolve(project, "licenses/MPL-2.0.txt"), resolve(licenseAssets, "MPL-2.0.txt"));
for (const file of await readdir(thirdPartyLicenses)) {
  await copyFile(resolve(thirdPartyLicenses, file), resolve(licenseAssets, file));
}
await build({
  entryPoints: [resolve(source, "duckdb-client.mjs")],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  outfile: resolve(assets, "duckdb.bundle.js")
});
await writeFile(resolve(assets, "_headers"), "/duckdb.wasm\n  Content-Type: application/wasm\n  Cache-Control: public, max-age=31536000, immutable\n");

const vercelDist = resolve(dist, "vercel");
await mkdir(vercelDist, { recursive: true });
const hostedHtml = APP_HTML.replace('<body data-ai-mode="local">', '<body data-ai-mode="hosted-demo">');
await writeFile(resolve(vercelDist, "index.html"), hostedHtml);
for (const file of ["analysis.mjs", "history.mjs", "sql.mjs", "receipt.mjs"]) await copyFile(resolve(source, file), resolve(vercelDist, file));
for (const file of ["analysis", "history", "sql"]) await copyFile(resolve(source, `${file}.mjs`), resolve(vercelDist, `${file}.js`));
await copyFile(resolve(source, "receipt.mjs"), resolve(vercelDist, "receipt.js"));
await writeFile(resolve(vercelDist, "app.js"), appSource);
for (const entry of await readdir(assets, { withFileTypes: true })) {
  if (entry.name === "_headers") continue;
  const sourcePath = resolve(assets, entry.name);
  const outputPath = resolve(vercelDist, entry.name);
  if (entry.isDirectory()) await cp(sourcePath, outputPath, { recursive: true });
  else await copyFile(sourcePath, outputPath);
}
console.log("Built the Worker modules, local demo assets, and isolated Vercel static output in dist/.");
