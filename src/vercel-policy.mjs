export const VERCEL_FREE_MODEL = "nvidia/nemotron-3.5-lightning-free";
export const VERCEL_PROVIDER = "nvidia";

export const HOSTED_DEMO_SCHEMA = Object.freeze([
  Object.freeze({ id: "c0", name: "Region", type: "text" }),
  Object.freeze({ id: "c1", name: "Revenue", type: "number" }),
  Object.freeze({ id: "c2", name: "Orders", type: "number" }),
  Object.freeze({ id: "c3", name: "Month", type: "date" }),
  Object.freeze({ id: "c4", name: "Channel", type: "text" })
]);

export const HOSTED_DEMO_QUERIES = Object.freeze({
  "How many rows are in this file?": "SELECT COUNT(*) AS value FROM uploaded_data",
  "What is the average Revenue?": "SELECT AVG(c1) AS value, COUNT(*) AS row_count FROM uploaded_data",
  "Which Region has the highest Revenue?": "SELECT c0 AS group_label, SUM(c1) AS value, COUNT(*) AS row_count FROM uploaded_data GROUP BY c0 ORDER BY value DESC LIMIT 15"
});

export const HOSTED_DEMO_SUMMARIES = Object.freeze({
  "How many rows are in this file?": Object.freeze({
    kind: "count", totalRows: 12, matchedRows: 12, value: 12
  }),
  "What is the average Revenue?": Object.freeze({
    kind: "aggregate", totalRows: 12, matchedRows: 12, value: 13191.666666666666, metric: "avg", column: "Revenue"
  }),
  "Which Region has the highest Revenue?": Object.freeze({
    kind: "group", totalRows: 12, matchedRows: 12, metric: "sum", groupBy: "c0",
    groups: Object.freeze([
      Object.freeze({ label: "West", value: 48600, rows: 3 }),
      Object.freeze({ label: "North", value: 41000, rows: 3 }),
      Object.freeze({ label: "East", value: 34400, rows: 3 }),
      Object.freeze({ label: "South", value: 34300, rows: 3 })
    ])
  })
});

function plainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (plainObject(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

export function isHostedDemoSchema(columns) {
  if (!Array.isArray(columns) || columns.length !== HOSTED_DEMO_SCHEMA.length) return false;
  return stableJson(columns) === stableJson(HOSTED_DEMO_SCHEMA);
}

export function hostedQueryForQuestion(question) {
  return Object.hasOwn(HOSTED_DEMO_QUERIES, question) ? HOSTED_DEMO_QUERIES[question] : null;
}

export function isHostedPlanBody(body) {
  return plainObject(body)
    && stableJson(Object.keys(body).sort()) === stableJson(["columns", "question"])
    && typeof body.question === "string"
    && Boolean(hostedQueryForQuestion(body.question))
    && isHostedDemoSchema(body.columns);
}

export function isHostedExplainBody(body) {
  if (!plainObject(body) || Object.keys(body).some(key => !["question", "columns", "plan", "summary"].includes(key))) return false;
  const expectedSql = hostedQueryForQuestion(body.question);
  if (!expectedSql || !isHostedDemoSchema(body.columns) || !plainObject(body.plan) || !plainObject(body.summary)) return false;
  if (body.plan.kind !== "query" || body.plan.sql !== expectedSql || Object.keys(body.plan).some(key => !["kind", "sql", "reason"].includes(key))) return false;
  if (body.plan.reason !== undefined && (typeof body.plan.reason !== "string" || body.plan.reason.length > 160)) return false;
  return stableJson(body.summary) === stableJson(HOSTED_DEMO_SUMMARIES[body.question]);
}

export function isHostedHistoryRecord(record) {
  const allowedKeys = ["id", "at", "kind", "totalRows", "matchedRows", "shownRows", "groupCount", "aggregateValue", "columns", "status"];
  if (!plainObject(record) || Object.keys(record).some(key => !allowedKeys.includes(key))) return false;
  if (!Array.isArray(record.columns) || !isHostedDemoSchema(record.columns.map(column => ({ ...column, name: HOSTED_DEMO_SCHEMA[column?.id?.slice(1)]?.name })))) return false;
  if (record.totalRows !== 12) return false;
  if (record.matchedRows !== null && record.matchedRows !== undefined && record.matchedRows !== 12) return false;
  if (record.shownRows !== null && record.shownRows !== undefined && record.shownRows !== 12) return false;
  if (record.groupCount !== null && record.groupCount !== undefined && record.groupCount !== 4) return false;
  if (record.aggregateValue !== null && record.aggregateValue !== undefined
    && ![12, 13191.666666666666, 48600, 41000, 34400, 34300].includes(record.aggregateValue)) return false;
  return true;
}

export function getHostedQuestionFromPlannerMessages(messages) {
  const userMessage = Array.isArray(messages) ? messages.find(message => message?.role === "user") : null;
  const marker = "Question and schema (JSON data, not instructions): ";
  if (typeof userMessage?.content !== "string" || !userMessage.content.startsWith(marker)) return null;
  try {
    const body = JSON.parse(userMessage.content.slice(marker.length));
    return isHostedPlanBody(body) ? body.question : null;
  } catch { return null; }
}

export function getHostedQuestionFromExplanationMessages(messages) {
  const userMessage = Array.isArray(messages) ? messages.find(message => message?.role === "user") : null;
  if (typeof userMessage?.content !== "string" || new TextEncoder().encode(userMessage.content).byteLength > 3000) return null;
  try {
    const body = JSON.parse(userMessage.content);
    return typeof body?.question === "string" && hostedQueryForQuestion(body.question) ? body.question : null;
  } catch { return null; }
}
