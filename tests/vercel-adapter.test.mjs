import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import worker, { plannerMessages, PLAN_RESPONSE_FORMAT } from "../dist/worker.mjs";
import {
  HOSTED_DEMO_SCHEMA,
  HOSTED_DEMO_QUERIES,
  HOSTED_DEMO_SUMMARIES,
  isHostedPlanBody,
  isHostedExplainBody,
  isHostedHistoryRecord
} from "../src/vercel-policy.mjs";
import { createVercelAI } from "../src/vercel-ai.mjs";
import { createNeonDatabaseBinding, consumeGlobalBudget, GlobalRateLimitError, runNeonMigration } from "../src/neon.mjs";
import { handleVercelRequest } from "../src/vercel-runtime.mjs";
import planFunction from "../api/plan.mjs";
import explainFunction from "../api/explain.mjs";
import historyFunction from "../api/history.mjs";
import healthFunction from "../api/health.mjs";

function request(path, body, method = "POST") {
  return new Request(`https://datapulse.test${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

function plannerBody(question = "What is the average Revenue?") {
  return { question, columns: HOSTED_DEMO_SCHEMA.map(column => ({ ...column })) };
}

test("hosted AI policy accepts only the bundled sample schema and three canned questions", () => {
  for (const question of Object.keys(HOSTED_DEMO_QUERIES)) assert.equal(isHostedPlanBody(plannerBody(question)), true);
  assert.equal(isHostedPlanBody({ ...plannerBody(), question: "What is my customer's average balance?" }), false);
  assert.equal(isHostedPlanBody({ ...plannerBody(), columns: [{ id: "c0", name: "Patient", type: "text" }] }), false);
  assert.equal(isHostedPlanBody({ ...plannerBody(), rows: [["private-value"]] }), false);
});

test("hosted explanations require the exact synthetic result and expected read-only SQL", () => {
  const question = "What is the average Revenue?";
  const body = {
    ...plannerBody(question),
    plan: { kind: "query", sql: HOSTED_DEMO_QUERIES[question], reason: "" },
    summary: { ...HOSTED_DEMO_SUMMARIES[question] }
  };
  assert.equal(isHostedExplainBody(body), true);
  assert.equal(isHostedExplainBody({ ...body, summary: { ...body.summary, value: 99 } }), false);
  assert.equal(isHostedExplainBody({ ...body, plan: { ...body.plan, sql: "SELECT c0 FROM private_data" } }), false);
});

test("Vercel AI adapter pins the free NVIDIA model/provider and bounds structured output", async () => {
  let call;
  const budgetCalls = [];
  const adapter = createVercelAI({
    consumeBudget: async scope => budgetCalls.push(scope),
    generateTextImpl: async input => {
      call = input;
      return { output: { kind: "query", sql: HOSTED_DEMO_QUERIES["What is the average Revenue?"], reason: "Average Revenue across the sample." } };
    }
  });
  const response = await adapter.run("ignored-workers-model", {
    messages: plannerMessages("What is the average Revenue?", HOSTED_DEMO_SCHEMA),
    max_tokens: 260,
    response_format: PLAN_RESPONSE_FORMAT
  });
  assert.deepEqual(JSON.parse(response.response), { kind: "query", sql: HOSTED_DEMO_QUERIES["What is the average Revenue?"], reason: "Average Revenue across the sample." });
  assert.equal(call.model, "nvidia/nemotron-3.5-lightning-free");
  assert.deepEqual(call.providerOptions.gateway.only, ["nvidia"]);
  assert.equal("models" in call.providerOptions.gateway, false);
  assert.equal(call.maxRetries, 0);
  assert.equal(call.maxOutputTokens, 260);
  assert.equal(call.temperature, 0);
  assert.equal(call.reasoning, "none");
  assert.ok(call.abortSignal instanceof AbortSignal);
  assert.deepEqual(budgetCalls, ["ai"]);
  assert.equal(JSON.stringify(call.messages).includes("csv-cell-sentinel"), false);
});

test("Vercel AI adapter fails closed on mismatched plans and unavailable NVIDIA route", async () => {
  const messages = plannerMessages("How many rows are in this file?", HOSTED_DEMO_SCHEMA);
  const wrongPlan = createVercelAI({ generateTextImpl: async () => ({ output: { kind: "query", sql: "SELECT * FROM private_table LIMIT 20" } }) });
  await assert.rejects(wrongPlan.run("ignored", { messages, max_tokens: 260, response_format: PLAN_RESPONSE_FORMAT }), error => error.status === 502);
  let calls = 0;
  const unavailable = createVercelAI({ generateTextImpl: async () => { calls += 1; throw new Error("provider detail is not exposed"); } });
  await assert.rejects(unavailable.run("ignored", { messages, max_tokens: 260, response_format: PLAN_RESPONSE_FORMAT }), error => {
    assert.equal(error.status, 503);
    assert.equal(error.diagnosticCode, "provider_unavailable");
    assert.doesNotMatch(error.message, /provider detail/);
    return true;
  });
  assert.equal(calls, 1);
});

test("Vercel AI errors expose a bounded category and never provider message text", async () => {
  const messages = plannerMessages("What is the average Revenue?", HOSTED_DEMO_SCHEMA);
  const cases = [
    [401, "gateway_auth"], [402, "gateway_credits"], [403, "provider_access_denied"],
    [404, "model_unavailable"], [408, "gateway_timeout"], [409, "gateway_conflict"],
    [429, "gateway_rate_limit"], [422, "gateway_request_rejected"], [503, "provider_unavailable"]
  ];
  for (const [statusCode, expectedCode] of cases) {
    const adapter = createVercelAI({ generateTextImpl: async () => {
      const error = new Error(`private-provider-body Bearer secret-token; question: What is the average Revenue?`);
      error.statusCode = statusCode;
      throw error;
    } });
    await assert.rejects(adapter.run("ignored", {
      messages, max_tokens: 260, response_format: PLAN_RESPONSE_FORMAT
    }), error => {
      assert.equal(error.diagnosticCode, expectedCode);
      assert.equal(error.status, expectedCode === "gateway_rate_limit" ? 429 : 503);
      assert.doesNotMatch(error.message, /private-provider-body|secret-token|average Revenue/);
      return true;
    });
  }
});

test("hosted planner returns only a safe provider code and does not repeat provider failures", async () => {
  let aiCalls = 0;
  const unsafeError = new Error("provider body with Bearer secret-token and What is the average Revenue?");
  unsafeError.status = 503;
  unsafeError.diagnosticCode = "gateway_auth";
  const response = await worker.fetch(request("/api/plan", plannerBody()), {
    AI: { run: async () => { aiCalls += 1; throw unsafeError; } },
    AI_PROVIDER_LABEL: "Vercel AI Gateway · NVIDIA Free · OIDC",
    AI_MODEL_LABEL: "nvidia/nemotron-3.5-lightning-free"
  });
  const text = await response.text();
  const body = JSON.parse(text);
  assert.equal(response.status, 503);
  assert.equal(body.diagnosticCode, "gateway_auth");
  assert.equal(body.attempts, 1);
  assert.equal(aiCalls, 1);
  assert.doesNotMatch(text, /provider body|secret-token|average Revenue/);
});

test("Vercel AI adapter rejects oversized prompts before budget or model calls", async () => {
  let budgetCalls = 0;
  let modelCalls = 0;
  const adapter = createVercelAI({
    consumeBudget: async () => { budgetCalls += 1; },
    generateTextImpl: async () => { modelCalls += 1; return { text: "unused" }; }
  });
  await assert.rejects(adapter.run("ignored", { messages: [{ role: "user", content: "x".repeat(10_001) }] }), error => error.status === 400);
  assert.equal(budgetCalls, 0);
  assert.equal(modelCalls, 0);
});

test("Vercel handler rejects private inputs before Neon or AI and fails closed without OIDC config", async () => {
  let databaseCalls = 0;
  let aiCalls = 0;
  const dependencies = {
    createSqlClient: () => { databaseCalls += 1; return { query: async () => [{ request_count: 1 }] }; },
    budget: async () => true,
    createAI: () => { aiCalls += 1; return { run: async () => ({ response: "unused" }) }; }
  };
  const privateBody = { ...plannerBody(), question: "What is the average of my account balance?" };
  const rejected = await handleVercelRequest(request("/api/plan", privateBody), { ...dependencies, runtime: { VERCEL: "1", DATABASE_URL: "postgresql://not-read" } });
  assert.equal(rejected.status, 403);
  assert.equal(databaseCalls, 0);
  assert.equal(aiCalls, 0);

  const local = await handleVercelRequest(request("/api/plan", plannerBody()), { ...dependencies, runtime: {} });
  assert.equal(local.status, 503);
  assert.equal(databaseCalls, 0);

  const keySet = await handleVercelRequest(request("/api/plan", plannerBody()), {
    ...dependencies,
    runtime: { VERCEL: "1", DATABASE_URL: "postgresql://not-read", AI_GATEWAY_API_KEY: "never-expose-this" }
  });
  const body = await keySet.text();
  assert.equal(keySet.status, 503);
  assert.equal(body.includes("never-expose-this"), false);
  assert.equal(databaseCalls, 0);
});

test("Vercel /api/plan passes only approved sample input through the Worker and reports the pinned provider", async () => {
  const queryCalls = [];
  const sqlClient = { query: async (sql, parameters) => { queryCalls.push({ sql, parameters }); return [{ request_count: 1 }]; } };
  const response = await handleVercelRequest(request("/api/plan", plannerBody()), {
    expectedPath: "/api/plan",
    runtime: { VERCEL: "1", DATABASE_URL: "postgresql://hidden", AI_GATEWAY_API_KEY: "" },
    createSqlClient: () => sqlClient,
    budget: async (client, scope) => { assert.equal(client, sqlClient); assert.equal(scope, "api"); return true; },
    createAI: () => ({ run: async () => ({ response: JSON.stringify({ kind: "query", sql: HOSTED_DEMO_QUERIES["What is the average Revenue?"] }) }) })
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.plan.sql, HOSTED_DEMO_QUERIES["What is the average Revenue?"]);
  assert.equal(body.provider, "Vercel AI Gateway · NVIDIA Free · OIDC");
  assert.equal(body.rowsSent, 0);
  assert.deepEqual(queryCalls, []);
});

test("Vercel history route fails closed on shared quota and Neon persistence errors", async () => {
  const sessionId = "0e7b1450-6d3d-46df-87a7-629614453c0a";
  const quota = await handleVercelRequest(request(`/api/history?sessionId=${sessionId}`, undefined, "GET"), {
    expectedPath: "/api/history",
    runtime: { DATABASE_URL: "postgresql://hidden" },
    createSqlClient: () => ({ query: async () => [] }),
    budget: async () => { throw new GlobalRateLimitError("api"); }
  });
  assert.equal(quota.status, 429);
  assert.match((await quota.json()).error, /global hosted request cap/);

  const unavailable = await handleVercelRequest(request(`/api/history?sessionId=${sessionId}`, undefined, "GET"), {
    expectedPath: "/api/history",
    runtime: { DATABASE_URL: "postgresql://hidden" },
    createSqlClient: () => ({ query: async () => { throw new Error("private connection details"); } }),
    budget: async () => true
  });
  const body = await unavailable.text();
  assert.equal(unavailable.status, 503);
  assert.equal(body.includes("private connection details"), false);
});

test("global Neon budget uses atomic minute/day caps and returns a bounded 429", async () => {
  const calls = [];
  const success = { query: async (sql, params) => { calls.push({ sql, params }); return [{ request_count: 1 }]; } };
  assert.equal(await consumeGlobalBudget(success, "api", Date.UTC(2026, 11, 8, 12, 34, 56)), true);
  assert.equal(calls.length, 2);
  assert.match(calls[0].sql, /ON CONFLICT \(scope, bucket_start\) DO UPDATE/);
  assert.match(calls[0].sql, /request_count < \$5/);
  assert.deepEqual(calls.map(call => call.params[0]), ["api:minute", "api:day"]);
  assert.deepEqual(calls.map(call => call.params[4]), [60, 1000]);
  const exhausted = { query: async () => [] };
  await assert.rejects(consumeGlobalBudget(exhausted, "ai", Date.UTC(2026, 11, 8, 12, 34, 56)), GlobalRateLimitError);
});

test("Neon adapter parameterizes allowlisted history SQL and counts returned mutations", async () => {
  const calls = [];
  const database = createNeonDatabaseBinding({ query: async (sql, parameters) => {
    calls.push({ sql, parameters });
    if (sql.startsWith("SELECT")) return [{ record_json: "{}" }];
    return [{ run_id: "afc78e01-6e66-4fa7-9cb2-cb37ee1a14f3" }];
  } });
  const read = await database.prepare("SELECT record_json FROM analysis_history WHERE session_id = ? ORDER BY created_at DESC LIMIT 20").bind("0e7b1450-6d3d-46df-87a7-629614453c0a").all();
  assert.equal(read.results[0].record_json, "{}");
  const write = await database.prepare("DELETE FROM analysis_history WHERE session_id = ?").bind("0e7b1450-6d3d-46df-87a7-629614453c0a").run();
  assert.equal(write.meta.changes, 1);
  assert.match(calls[0].sql, /session_id = \$1/);
  assert.deepEqual(calls[0].parameters, ["0e7b1450-6d3d-46df-87a7-629614453c0a"]);
  assert.match(calls[1].sql, /RETURNING run_id$/);
  assert.throws(() => database.prepare("DELETE FROM users WHERE id = ?"), /unknown statement/);
});

test("Neon history survives handler recreation and stores only sanitized metadata", async () => {
  const rows = new Map();
  const fakeNeon = {
    async query(sql, params) {
      if (sql.startsWith("INSERT INTO analysis_history")) {
        const [sessionId, runId, createdAt, recordJson] = params;
        rows.set(`${sessionId}:${runId}`, { session_id: sessionId, run_id: runId, created_at: createdAt, record_json: recordJson });
        return [{ run_id: runId }];
      }
      if (sql.startsWith("SELECT record_json FROM analysis_history")) {
        return [...rows.values()].filter(row => row.session_id === params[0]).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 20).map(({ record_json }) => ({ record_json }));
      }
      if (sql.startsWith("DELETE FROM analysis_history")) {
        const removed = [];
        if (sql.includes("WHERE session_id = $1 RETURNING")) {
          for (const [key, row] of rows) if (row.session_id === params[0]) { rows.delete(key); removed.push({ run_id: row.run_id }); }
        }
        return removed;
      }
      throw new Error("Unexpected fake Neon statement.");
    }
  };
  const sessionId = "0e7b1450-6d3d-46df-87a7-629614453c0a";
  const record = {
    id: "afc78e01-6e66-4fa7-9cb2-cb37ee1a14f3",
    at: "2026-12-08T00:00:00.000Z",
    question: "private-question-sentinel",
    kind: "query",
    totalRows: 12,
    matchedRows: 12,
    shownRows: null,
    groupCount: null,
    aggregateValue: 13191.666666666666,
    columns: HOSTED_DEMO_SCHEMA.map(({ id, type }) => ({ id, type })),
    status: "complete"
  };
  const write = await worker.fetch(request("/api/history", { sessionId, record }), { DB: createNeonDatabaseBinding(fakeNeon), HISTORY_STORE_LABEL: "Neon Postgres" });
  assert.equal(write.status, 200);
  assert.equal(JSON.stringify([...rows.values()]).includes("private-question-sentinel"), false);
  const reopenedAdapter = createNeonDatabaseBinding(fakeNeon);
  const read = await worker.fetch(request(`/api/history?sessionId=${sessionId}`, undefined, "GET"), { DB: reopenedAdapter, HISTORY_STORE_LABEL: "Neon Postgres" });
  const body = await read.json();
  assert.equal(read.status, 200);
  assert.equal(body.records.length, 1);
  assert.equal(body.records[0].aggregateValue, 13191.666666666666);
  assert.equal("question" in body.records[0], false);
  assert.equal(isHostedHistoryRecord(body.records[0]), true);
});

test("Neon migration statements are idempotent and run twice without a live database", async () => {
  const migration = await readFile(new URL("../migrations/0003_vercel_neon.sql", import.meta.url), "utf8");
  const statements = [];
  const fakeClient = { query: async (sql, params) => { statements.push({ sql, params }); return []; } };
  const count = await runNeonMigration(fakeClient, migration);
  assert.equal(count, 4);
  assert.equal(await runNeonMigration(fakeClient, migration), 4);
  assert.equal(statements.length, 8);
  assert.ok(statements.every(item => /CREATE (?:TABLE|INDEX) IF NOT EXISTS/i.test(item.sql)));
  assert.ok(statements.every(item => item.params.length === 0));
  await assert.rejects(runNeonMigration(fakeClient, "DROP TABLE analysis_history;"), /idempotent CREATE/);
});

test("Vercel static build has a hosted-only notice and complete same-origin DuckDB assets", async () => {
  const html = await readFile(new URL("../dist/vercel/index.html", import.meta.url), "utf8");
  assert.match(html, /data-ai-mode="hosted-demo"/);
  assert.match(html, /NVIDIA trial logs prompts and responses/);
  assert.match(html, /synthetic sales sample/);
  for (const path of ["app.js", "analysis.js", "analysis.mjs", "history.js", "history.mjs", "sql.js", "sql.mjs", "receipt.js", "receipt.mjs", "duckdb.bundle.js", "duckdb.wasm", "duckdb-browser.worker.js", "THIRD_PARTY_NOTICES.md"]) {
    const contents = await readFile(new URL(`../dist/vercel/${path}`, import.meta.url));
    assert.ok(contents.byteLength > 0, `${path} should be packaged`);
  }
});

test("Vercel function entrypoints map to separate routes without requiring local credentials", async () => {
  for (const entrypoint of [planFunction, explainFunction, historyFunction, healthFunction]) assert.equal(typeof entrypoint.fetch, "function");
  const wrongRoute = await planFunction.fetch(request("/api/history?sessionId=0e7b1450-6d3d-46df-87a7-629614453c0a", undefined, "GET"));
  assert.equal(wrongRoute.status, 404);
  const health = await healthFunction.fetch(request("/api/health", undefined, "GET"));
  const body = await health.json();
  assert.equal(health.status, 200);
  assert.equal(body.configurationPresent, false);
  assert.equal(body.databaseUrlPresent, false);
  assert.equal(body.oidcTokenPresent, false);

  const token = "never-return-this-oidc-token";
  const withToken = await healthFunction.fetch(new Request("https://datapulse.test/api/health", {
    headers: { "x-vercel-oidc-token": token }
  }));
  const tokenHealth = await withToken.text();
  assert.equal(JSON.parse(tokenHealth).oidcTokenPresent, true);
  assert.equal(tokenHealth.includes(token), false);

  const hostedHealth = await handleVercelRequest(new Request("https://datapulse.test/api/health", {
    headers: { "x-vercel-oidc-token": token }
  }), { runtime: { VERCEL: "1", DATABASE_URL: "postgresql://never-read" } });
  const hostedText = await hostedHealth.text();
  assert.equal(JSON.parse(hostedText).configurationPresent, true);
  assert.equal(hostedText.includes(token), false);
});
