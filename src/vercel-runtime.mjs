import worker from "../dist/worker.mjs";
import { consumeGlobalBudget, createNeonClient, createNeonDatabaseBinding, GlobalRateLimitError } from "./neon.mjs";
import { createVercelAI } from "./vercel-ai.mjs";
import { isHostedExplainBody, isHostedHistoryRecord, isHostedPlanBody } from "./vercel-policy.mjs";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" };
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

async function readJson(request, limit) {
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > limit) throw new RangeError("Request is too large.");
  const body = request.clone().body;
  if (!body) throw new Error("A JSON request body is required.");
  const reader = body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); throw new RangeError("Request is too large."); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  const text = new TextDecoder().decode(bytes);
  return JSON.parse(text);
}

async function hostedPayloadAllowed(request, path) {
  try {
    const body = await readJson(request, path === "/api/plan" ? 12_000 : 6_000);
    if (path === "/api/plan") return isHostedPlanBody(body);
    if (path === "/api/explain") return isHostedExplainBody(body);
    if (path === "/api/history" && request.method === "POST") {
      return Boolean(body && typeof body === "object" && !Array.isArray(body)
        && Object.keys(body).every(key => ["sessionId", "record"].includes(key))
        && SESSION_ID.test(body.sessionId || "")
        && isHostedHistoryRecord(body.record));
    }
    return true;
  } catch { return false; }
}

function configResponse(message) {
  return json({ error: message }, 503);
}

export async function handleVercelRequest(request, {
  expectedPath,
  runtime = process.env,
  createSqlClient = createNeonClient,
  budget = consumeGlobalBudget,
  createAI = createVercelAI
} = {}) {
  const url = new URL(request.url);
  if (expectedPath && url.pathname !== expectedPath) return json({ error: "Not found." }, 404);
  const path = url.pathname;
  if (!["/api/plan", "/api/explain", "/api/history", "/api/health"].includes(path)) return json({ error: "Not found." }, 404);
  if (["/api/plan", "/api/explain"].includes(path) && !(await hostedPayloadAllowed(request, path))) {
    return json({ error: "Hosted AI accepts only the included synthetic sample and its three built-in questions. No inference request was made." }, 403);
  }
  if (path === "/api/history" && request.method === "POST" && !(await hostedPayloadAllowed(request, path))) {
    return json({ error: "Hosted history accepts only sanitized metadata from the included synthetic sample." }, 400);
  }
  if (path === "/api/health") {
    if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
    const oidcTokenPresent = Boolean(request.headers.get("x-vercel-oidc-token"));
    return json({
      ok: true,
      provider: "Vercel AI Gateway · NVIDIA Free · OIDC",
      model: "nvidia/nemotron-3.5-lightning-free",
      configurationPresent: Boolean(runtime.DATABASE_URL && runtime.VERCEL === "1" && !runtime.AI_GATEWAY_API_KEY && oidcTokenPresent),
      databaseUrlPresent: Boolean(runtime.DATABASE_URL),
      oidcTokenPresent,
      historyStore: "Neon Postgres",
      mode: "synthetic-demo-only"
    });
  }

  const needsAi = path === "/api/plan" || path === "/api/explain";
  if (needsAi && runtime.VERCEL !== "1") return configResponse("Hosted inference requires a Vercel deployment with project OIDC authentication.");
  if (needsAi && runtime.AI_GATEWAY_API_KEY) return configResponse("Stored AI Gateway keys are disabled; the hosted adapter requires Vercel OIDC.");
  if (typeof runtime.DATABASE_URL !== "string" || !runtime.DATABASE_URL) return configResponse("DATABASE_URL is required for Neon history and global request limits.");

  let sqlClient;
  try { sqlClient = createSqlClient(runtime.DATABASE_URL); }
  catch { return configResponse("Neon configuration is unavailable."); }
  try { await budget(sqlClient, "api"); }
  catch (error) {
    if (error instanceof GlobalRateLimitError || error?.status === 429) return json({ error: "The global hosted request cap has been reached. Try again after the current window." }, 429);
    return configResponse("The Neon request budget is unavailable.");
  }

  try {
    const env = {
      DB: createNeonDatabaseBinding(sqlClient),
      HISTORY_STORE_LABEL: "Neon Postgres",
      AI_PROVIDER_LABEL: "Vercel AI Gateway · NVIDIA Free · OIDC",
      AI_MODEL_LABEL: "nvidia/nemotron-3.5-lightning-free"
    };
    if (needsAi) env.AI = createAI({ consumeBudget: scope => budget(sqlClient, scope) });
    return await worker.fetch(request, env);
  }
  catch { return configResponse("The hosted DataPulse request could not be completed."); }
}

export function createVercelHandler(expectedPath, options = {}) {
  return { fetch: request => handleVercelRequest(request, { ...options, expectedPath }) };
}

export { hostedPayloadAllowed };
