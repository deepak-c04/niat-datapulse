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

function safeError(message, status = 503) {
  const error = new Error(message);
  error.status = status;
  return error;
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
          maxOutputTokens: Math.max(32, Math.min(Number.isInteger(input.max_tokens) ? input.max_tokens : 120, 300)),
          maxRetries: 0,
          abortSignal: AbortSignal.timeout(25_000),
          providerOptions: { gateway: { only: [VERCEL_PROVIDER] } }
        });
      } catch {
        throw safeError("The pinned NVIDIA free model route is unavailable; no provider fallback is allowed.", 503);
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
