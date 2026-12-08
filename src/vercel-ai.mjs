import { generateText, jsonSchema, Output } from "ai";
import {
  VERCEL_FREE_MODEL,
  VERCEL_PROVIDER,
  getHostedQuestionFromPlannerMessages,
  getHostedQuestionFromExplanationMessages,
  hostedQueryForQuestion
} from "./vercel-policy.mjs";

const PLAN_SCHEMA = jsonSchema({
  type: "object",
  additionalProperties: false,
  properties: {
    kind: { type: "string", enum: ["query", "clarify", "unsupported"] },
    sql: { type: "string" },
    reason: { type: "string" }
  },
  required: ["kind", "sql"]
});

function safeError(message, status = 503, diagnosticCode) {
  const error = new Error(message);
  error.status = status;
  if (diagnosticCode) error.diagnosticCode = diagnosticCode;
  return error;
}

function providerFailure(error) {
  let current = error;
  const visited = new Set();
  for (let depth = 0; current && depth < 3 && !visited.has(current); depth += 1) {
    visited.add(current);
    const status = Number(current.statusCode ?? current.status);
    if (current.name === "GatewayAuthenticationError" || current.type === "authentication_error" || status === 401) return { code: "gateway_auth", status: 503 };
    if (status === 402) return { code: "gateway_credits", status: 503 };
    if (status === 403) return { code: "provider_access_denied", status: 503 };
    if (status === 404) return { code: "model_unavailable", status: 503 };
    if (status === 408 || status === 504) return { code: "gateway_timeout", status: 503 };
    if (status === 409) return { code: "gateway_conflict", status: 503 };
    if (status === 429) return { code: "gateway_rate_limit", status: 429 };
    if (status === 400 || status === 422) return { code: "gateway_request_rejected", status: 503 };
    if (status >= 500 && status <= 599) return { code: "provider_unavailable", status: 503 };
    current = current.cause;
  }
  return { code: "provider_unavailable", status: 503 };
}

function boundedMessages(messages) {
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 3) return false;
  if (messages.some(message => !message || !["system", "user"].includes(message.role) || typeof message.content !== "string")) return false;
  return new TextEncoder().encode(JSON.stringify(messages)).byteLength <= 10_000;
}

export function createVercelAI({ generateTextImpl = generateText, consumeBudget = async () => true } = {}) {
  if (typeof generateTextImpl !== "function" || typeof consumeBudget !== "function") throw new TypeError("The hosted AI adapter dependencies are invalid.");
  return {
    async run(_ignoredWorkerModel, input) {
      if (!input || !boundedMessages(input.messages)) throw safeError("The hosted prompt exceeded its demo bounds.", 400);
      const isPlan = Boolean(input.response_format?.json_schema?.schema);
      const question = isPlan
        ? getHostedQuestionFromPlannerMessages(input.messages)
        : getHostedQuestionFromExplanationMessages(input.messages);
      if (!question) throw safeError("Hosted inference accepts only the synthetic demo questions.", 403);
      if (!hostedQueryForQuestion(question)) throw safeError("The hosted demo route is unavailable.", 503);

      await consumeBudget("ai");
      let result;
      try {
        result = await generateTextImpl({
          model: VERCEL_FREE_MODEL,
          messages: input.messages,
          ...(isPlan ? { output: Output.object({ name: "safe_sql_query", schema: PLAN_SCHEMA }) } : { output: Output.text() }),
          temperature: 0,
          reasoning: "none",
          maxOutputTokens: Math.max(32, Math.min(Number.isInteger(input.max_tokens) ? input.max_tokens : 120, 300)),
          maxRetries: 0,
          abortSignal: AbortSignal.timeout(25_000),
          providerOptions: { gateway: { only: [VERCEL_PROVIDER] } }
        });
      } catch (error) {
        const failure = providerFailure(error);
        throw safeError("The pinned NVIDIA free model route is unavailable; no provider fallback is allowed.", failure.status, failure.code);
      }

      if (isPlan) {
        const expectedSql = hostedQueryForQuestion(question);
        const output = result?.output;
        if (!output || output.kind !== "query" || output.sql !== expectedSql || Object.keys(output).some(key => !["kind", "sql", "reason"].includes(key))) {
          throw safeError("The planner result did not match the synthetic sample calculation.", 502);
        }
        if (output.reason !== undefined && (typeof output.reason !== "string" || output.reason.length > 160)) throw safeError("The planner result exceeded its output bounds.", 502);
        const response = JSON.stringify(output);
        if (response.length > 2_000) throw safeError("The planner result exceeded its output bounds.", 502);
        return { response };
      }

      if (typeof result?.text !== "string" || result.text.length > 2_000) throw safeError("The explanation exceeded its output bounds.", 502);
      return { response: result.text };
    }
  };
}

export { PLAN_SCHEMA };
