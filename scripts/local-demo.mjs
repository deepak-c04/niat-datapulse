import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import worker from "../dist/worker.mjs";

export const LOCAL_OLLAMA_URL = "http://127.0.0.1:11434/api/chat";
export const LOCAL_OLLAMA_MODEL = "qwen3.5:9b";
export const LOCAL_DEMO_HOST = "127.0.0.1";
export const LOCAL_DEMO_PORT = 4179;

const project = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function createLocalAI(fetchImpl = globalThis.fetch) {
  return {
    async run(_workersModel, input) {
      if (!input || !Array.isArray(input.messages)) throw new Error("The local model input is invalid.");
      const payload = {
        model: LOCAL_OLLAMA_MODEL,
        messages: input.messages,
        stream: false,
        think: false,
        options: {
          temperature: Number.isFinite(input.temperature) ? input.temperature : 0,
          num_predict: Number.isInteger(input.max_tokens) ? Math.min(input.max_tokens, 300) : 160
        }
      };
      const schema = input.response_format?.json_schema?.schema;
      if (schema && typeof schema === "object") payload.format = schema;
      let response;
      try {
        response = await fetchImpl(LOCAL_OLLAMA_URL, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(120000)
        });
      } catch {
        throw new Error("The loopback Ollama service could not be reached.");
      }
      if (!response.ok) throw new Error("The loopback Ollama service returned an error.");
      let result;
      try { result = await response.json(); }
      catch { throw new Error("The loopback Ollama response was invalid."); }
      if (typeof result?.message?.content !== "string") throw new Error("The loopback Ollama response contained no text.");
      return { response: result.message.content };
    }
  };
}

export function createLocalSqliteBinding(database) {
  return {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            all: async () => ({ results: database.prepare(sql).all(...values) }),
            run: async () => {
              const result = database.prepare(sql).run(...values);
              return { meta: { changes: Number(result.changes) } };
            }
          };
        }
      };
    }
  };
}

function mimeType(path) {
  const extension = extname(path).toLowerCase();
  return ({
    ".js": "text/javascript; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
    ".wasm": "application/wasm",
    ".txt": "text/plain; charset=utf-8"
  })[extension] || "application/octet-stream";
}

function assetsBinding(assetsDirectory) {
  const root = resolve(assetsDirectory);
  return {
    async fetch(request) {
      const pathname = decodeURIComponent(new URL(request.url).pathname);
      const filePath = resolve(root, `.${pathname}`);
      if (!filePath.startsWith(root + sep)) return new Response("Not found", { status: 404 });
      try {
        const bytes = await readFile(filePath);
        return new Response(bytes, { headers: { "content-type": mimeType(filePath), "x-content-type-options": "nosniff" } });
      } catch {
        return new Response("Not found", { status: 404 });
      }
    }
  };
}

async function readRequestBody(request, maxBytes = 16000) {
  const parts = [];
  let size = 0;
  for await (const part of request) {
    size += part.byteLength;
    if (size > maxBytes) throw new RangeError("Request body is too large.");
    parts.push(part);
  }
  return Buffer.concat(parts, size);
}

function sendNodeResponse(response, webResponse) {
  response.writeHead(webResponse.status, Object.fromEntries(webResponse.headers.entries()));
  webResponse.arrayBuffer().then(buffer => response.end(Buffer.from(buffer))).catch(() => response.end());
}

export async function startLocalDemo() {
  const origin = `http://${LOCAL_DEMO_HOST}:${LOCAL_DEMO_PORT}`;
  const stateDirectory = resolve(project, ".wrangler");
  const assetsDirectory = resolve(project, "dist/assets");
  await mkdir(stateDirectory, { recursive: true });
  const database = new DatabaseSync(resolve(stateDirectory, "local-demo.sqlite"));
  database.exec(await readFile(resolve(project, "migrations/0001_create_analysis_history.sql"), "utf8"));
  database.exec(await readFile(resolve(project, "migrations/0002_remove_legacy_question_text.sql"), "utf8"));
  const env = {
    AI: createLocalAI(),
    AI_PROVIDER_LABEL: "Ollama · loopback",
    AI_MODEL_LABEL: LOCAL_OLLAMA_MODEL,
    DB: createLocalSqliteBinding(database),
    HISTORY_STORE_LABEL: "Local SQLite",
    ASSETS: assetsBinding(assetsDirectory)
  };
  const server = createServer(async (incoming, response) => {
    if (incoming.headers.host !== `${LOCAL_DEMO_HOST}:${LOCAL_DEMO_PORT}`) {
      response.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
      response.end("Use the loopback DataPulse URL.");
      return;
    }
    const requestOrigin = incoming.headers.origin;
    if (requestOrigin && requestOrigin !== origin) {
      response.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
      response.end("Cross-origin requests are not accepted.");
      return;
    }
    try {
      const method = incoming.method || "GET";
      const body = ["GET", "HEAD"].includes(method) ? undefined : await readRequestBody(incoming);
      const request = new Request(`${origin}${incoming.url || "/"}`, {
        method,
        headers: incoming.headers,
        body
      });
      const webResponse = await worker.fetch(request, env);
      sendNodeResponse(response, webResponse);
    } catch (error) {
      const status = error instanceof RangeError ? 413 : 500;
      response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      response.end(JSON.stringify({ error: status === 413 ? "Request body is too large." : "The local DataPulse server could not complete this request." }));
    }
  });
  server.listen(LOCAL_DEMO_PORT, LOCAL_DEMO_HOST, () => {
    process.stdout.write(`DataPulse local demo: ${origin}\n`);
    process.stdout.write(`AI: ${LOCAL_OLLAMA_MODEL} at ${LOCAL_OLLAMA_URL}\n`);
    process.stdout.write("History: file-backed SQLite in .wrangler/local-demo.sqlite\n");
    process.stdout.write("Network boundary: loopback only; no Cloudflare Worker is contacted.\n");
  });
  server.on("close", () => database.close());
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await startLocalDemo();
