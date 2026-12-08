import { parseCsv, profileCsv } from "/analysis.js";
import { validateSql, buildExplanation } from "/sql.js";
import { runDuckDbQuery } from "/duckdb.bundle.js";
import { getSessionId, createRunId } from "/history.js";
import { createAnalysisReceipt, serializeAnalysisReceipt } from "/receipt.js";

const $ = id => document.getElementById(id);
const HOSTED_DEMO_MODE = document.body.dataset.aiMode === "hosted-demo";
let storage = null;
try { storage = window.localStorage; } catch { /* Persistent session history may be unavailable. */ }
const browserSession = getSessionId(storage);
const state = { dataset: null, profile: null, fileName: "", isSyntheticDemo: false, sessionId: browserSession.id };
const trace = [];
let currentReceipt = null;
let historyStore = "persistent store";
let aiProvider = "server-side AI";
const demoCsv = "Region,Revenue,Orders,Month,Channel\nNorth,12600,84,2026-01,Retail\nSouth,9400,67,2026-01,Online\nWest,15100,93,2026-01,Retail\nEast,11200,71,2026-01,Online\nNorth,13900,91,2026-02,Online\nSouth,11800,76,2026-02,Retail\nWest,17200,103,2026-02,Online\nEast,10800,68,2026-02,Retail\nNorth,14500,96,2026-03,Retail\nSouth,13100,88,2026-03,Online\nWest,16300,99,2026-03,Retail\nEast,12400,82,2026-03,Online\n";
const hostedDemoQuestions = ["How many rows are in this file?", "What is the average Revenue?", "Which Region has the highest Revenue?"];

if (HOSTED_DEMO_MODE) {
  $("hostedAIDisclosure").hidden = false;
  $("dropzone").hidden = true;
  $("fileInput").disabled = true;
  $("question").readOnly = true;
  $("question").placeholder = "Choose one of the synthetic demo questions below.";
  $("askButton").disabled = true;
  $("askButton").firstChild.textContent = "Run sample query ";
  $("uploadTitle").textContent = "Synthetic sample only";
  $("uploadTitle").parentElement.parentElement.querySelector(".subhead").textContent = "Load the bundled sample; CSV rows are analyzed locally in your browser.";
  $("demoButton").textContent = "Load the included synthetic sample";
  $("examples").replaceChildren();
  hostedDemoQuestions.forEach(prompt => {
    const chip = html("button", "chip", prompt);
    chip.type = "button";
    chip.addEventListener("click", () => { $("question").value = prompt; $("question").focus(); });
    $("examples").append(chip);
  });
}

function setStatus(id, message, error) {
  const node = $(id);
  node.textContent = message || "";
  node.classList.toggle("error", Boolean(error));
}

function html(tag, className, value) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (value !== undefined) element.textContent = String(value);
  return element;
}

function addTrace(title, detail, observation, isError = false) {
  trace.push({ title, detail, observation, isError: Boolean(isError) });
  const list = $("traceList");
  list.replaceChildren();
  trace.forEach((item, index) => {
    const row = html("div", "trace-item");
    const icon = html("div", "trace-icon" + (item.isError ? " error" : ""), item.isError ? "!" : String(index + 1));
    const body = html("div", "trace-body");
    body.append(html("div", "trace-head", item.title), html("div", "trace-detail", item.detail));
    if (item.observation) body.append(html("div", "trace-code", item.observation));
    row.append(icon, body);
    list.append(row);
  });
}

function downloadReceipt() {
  if (!currentReceipt) return;
  const blob = new Blob([serializeAnalysisReceipt(currentReceipt)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `datapulse-receipt-${currentReceipt.dataset.fingerprint.slice(7, 19)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function renderHistory(records) {
  const list = $("historyList");
  list.replaceChildren();
  if (!records.length) {
    list.append(html("div", "emptytrace", "No saved runs yet."));
    return;
  }
  records.slice(0, 8).forEach(record => {
    const item = html("div", "history-item");
    item.append(html("div", "history-q", "Saved " + record.kind + " analysis"));
    const when = new Date(record.at).toLocaleString();
    const rows = Number.isInteger(record.matchedRows) ? " · " + record.matchedRows + " matching rows" : Number.isInteger(record.shownRows) ? " · " + record.shownRows + " shown" : "";
    item.append(html("div", "history-meta", when + " · " + record.kind + rows + " · " + record.status));
    if (Number.isFinite(record.aggregateValue)) item.append(html("div", "history-meta", "Aggregate result: " + record.aggregateValue));
    if (Number.isInteger(record.groupCount)) item.append(html("div", "history-meta", record.groupCount + " aggregate groups"));
    list.append(item);
  });
}

async function loadHistory(traceRun = false) {
  const input = { sessionIdPresent: Boolean(state.sessionId), limit: 20 };
  if (traceRun) addTrace("Persistent history · GET /api/history", "Reads saved records for this browser session. The random session scope is stored locally; CSV data is not.", JSON.stringify(input, null, 2));
  try {
    const response = await fetch("/api/history?sessionId=" + encodeURIComponent(state.sessionId));
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || "Persistent history is temporarily unavailable.");
    historyStore = typeof body.store === "string" ? body.store : historyStore;
    $("historyStoreName").textContent = historyStore;
    renderHistory(Array.isArray(body.records) ? body.records : []);
    if (traceRun) addTrace(`Observation · ${historyStore} history read`, "Persistent history returned sanitized records; raw CSV cells are not stored.", JSON.stringify({ store: historyStore, recordCount: body.records.length, rowsSent: body.rowsSent }));
    return true;
  } catch (error) {
    if (traceRun) addTrace("Persistent history · read failed", "The analysis remains available, but saved records could not be loaded.", JSON.stringify({ operation: "read", status: "failed" }), true);
    return false;
  }
}

function historyRecord(plan, result, status) {
  return {
    id: createRunId(),
    at: new Date().toISOString(),
    kind: plan ? plan.kind : "error",
    totalRows: state.profile ? state.profile.rowCount : 0,
    matchedRows: result && Number.isInteger(result.matchedRows) ? result.matchedRows : result && result.kind === "count" && Number.isInteger(result.value) ? result.value : null,
    shownRows: result && Number.isInteger(result.shownRows) ? result.shownRows : null,
    groupCount: result && result.kind === "group" ? result.results.length : null,
    aggregateValue: result && ["count", "aggregate"].includes(result.kind) && Number.isFinite(result.value) ? result.value : null,
    columns: state.dataset ? state.dataset.columns.map(({ id, type }) => ({ id, type })) : [{ id: "c0", type: "text" }],
    status
  };
}

function historyTrace(record) {
  return {
    recordId: record.id,
    kind: record.kind,
    totalRows: record.totalRows,
    matchedRows: record.matchedRows,
    shownRows: record.shownRows,
    groupCount: record.groupCount,
    aggregateValuePresent: Number.isFinite(record.aggregateValue),
    aggregateValueType: Number.isFinite(record.aggregateValue) ? "number" : "null",
    columnIdsAndTypes: record.columns,
    status: record.status
  };
}

function traceSummary(summary) {
  const safe = { kind: summary.kind, totalRows: summary.totalRows };
  if (Number.isInteger(summary.matchedRows)) safe.matchedRows = summary.matchedRows;
  if (Number.isInteger(summary.shownRows)) safe.shownRows = summary.shownRows;
  if (summary.kind === "rows") safe.truncated = Boolean(summary.truncated);
  if (summary.kind === "group") {
    safe.groupCount = summary.groups.length;
    safe.metric = summary.metric;
    safe.groupById = summary.groupBy;
  }
  if (summary.kind === "aggregate") {
    safe.metric = summary.metric;
    safe.columnId = summary.column;
    safe.valueType = Number.isFinite(summary.value) ? "number" : "null";
  }
  if (summary.kind === "count") safe.valueType = "integer";
  return safe;
}

function traceParameterInfo(query) {
  return {
    parameterCount: query.parameters.length,
    parameterTypes: query.parameters.map(value => value === null ? "null" : typeof value)
  };
}

async function saveSession(plan, result, status) {
  const record = historyRecord(plan, result, status);
  addTrace(`${historyStore} · POST /api/history`, "Sanitized metadata only; question text, SQL, filter values, CSV cells, and row previews are omitted.", JSON.stringify(historyTrace(record), null, 2));
  try {
    const response = await fetch("/api/history", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sessionId: state.sessionId, record })
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `${historyStore} could not save this run.`);
    historyStore = typeof body.store === "string" ? body.store : historyStore;
    $("historyStoreName").textContent = historyStore;
    addTrace(`Observation · ${historyStore} history saved`, "The persistent record was written. No CSV row values are stored.", JSON.stringify({ ok: body.ok, recordId: body.record.id, store: historyStore, rowsSent: 0 }));
    await loadHistory(false);
    return true;
  } catch (error) {
    addTrace("Persistent history · write failed", "The query result is still available, but this run will not appear in persistent history.", JSON.stringify({ operation: "write", status: "failed" }), true);
    setStatus("questionStatus", "The analysis finished, but persistent history could not be saved. The result remains on screen.", true);
    return false;
  }
}

function renderProfile() {
  const p = state.profile;
  $("profilePanel").hidden = false;
  $("stats").replaceChildren();
  [[p.rowCount, "rows"], [p.columnCount, "columns"], [p.missingCells, "missing cells"]].forEach(([value, label]) => {
    const box = html("div", "stat");
    box.append(html("div", "stat-num", Number(value).toLocaleString()), html("div", "stat-label", label));
    $("stats").append(box);
  });
  $("columns").replaceChildren();
  p.columns.forEach(column => {
    const card = html("div", "column-card");
    const top = html("div", "column-top");
    top.append(html("span", "column-name", column.name), html("span", "type-tag", column.type));
    card.append(top, html("div", "column-meta", column.unique + " unique · " + column.missing + " missing"));
    $("columns").append(card);
  });
  const preview = state.dataset.rows.slice(0, 5);
  const head = html("tr", "");
  state.dataset.columns.slice(0, 6).forEach(column => head.append(html("th", "", column.name)));
  $("previewHead").replaceChildren(head);
  const body = document.createDocumentFragment();
  preview.forEach(values => {
    const tr = html("tr", "");
    values.slice(0, 6).forEach(value => tr.append(html("td", "", value)));
    body.append(tr);
  });
  $("previewBody").replaceChildren(body);
  $("previewWrap").hidden = false;
  const numberColumn = p.columns.find(column => column.type === "number");
  const groupColumn = p.columns.find(column => column.type === "text" || column.type === "boolean");
  const prompts = HOSTED_DEMO_MODE ? hostedDemoQuestions : ["How many rows are in this file?", ...(numberColumn ? ["What is the average " + numberColumn.name + "?"] : []), ...(numberColumn && groupColumn ? ["Which " + groupColumn.name + " has the highest " + numberColumn.name + "?"] : [])];
  $("examples").replaceChildren();
  prompts.forEach(prompt => {
    const chip = html("button", "chip", prompt);
    chip.type = "button";
    chip.addEventListener("click", () => { $("question").value = prompt; $("question").focus(); });
    $("examples").append(chip);
  });
}

function recordFile(text, name, isSyntheticDemo = false) {
  if (HOSTED_DEMO_MODE && !isSyntheticDemo) {
    setStatus("uploadStatus", "Hosted AI accepts only the included synthetic sample. No file was read or sent.", true);
    return;
  }
  try {
    state.dataset = parseCsv(text);
    state.isSyntheticDemo = isSyntheticDemo;
    if (HOSTED_DEMO_MODE) $("askButton").disabled = !isSyntheticDemo;
    state.profile = profileCsv(state.dataset);
    state.fileName = name;
    $("fileName").textContent = name;
    $("fileMeta").textContent = state.profile.rowCount.toLocaleString() + " rows · " + state.profile.columnCount + " columns";
    $("fileBadge").classList.add("show");
    renderProfile();
    $("resultSection").classList.remove("show");
    trace.length = 0;
    addTrace("File API · local CSV profile", "The browser parsed the file and profiled the schema locally. File name and column labels are redacted; no upload request was made.", JSON.stringify({
      rowCount: state.profile.rowCount,
      columnCount: state.profile.columnCount,
      missingCells: state.profile.missingCells,
      columnIdsAndTypes: state.profile.columns.map(({ id, type }) => ({ id, type }))
    }, null, 2));
    setStatus("uploadStatus", "Profile ready. Your CSV rows remain on this device.", false);
    setStatus("questionStatus", "", false);
  } catch (error) {
    setStatus("uploadStatus", error.message || "Could not read this CSV.", true);
    addTrace("File API · CSV validation failed", "The file could not be profiled; no AI request was made. Error details are redacted.", JSON.stringify({ status: "rejected", details: "[redacted]" }), true);
  }
}

async function readFile(file) {
  if (!file) return;
  if (HOSTED_DEMO_MODE) { setStatus("uploadStatus", "Hosted AI accepts only the included synthetic sample. No file was read or sent.", true); return; }
  if (!file.name.toLowerCase().endsWith(".csv") && file.type !== "text/csv") { setStatus("uploadStatus", "Choose a .csv file.", true); return; }
  if (file.size > 2 * 1024 * 1024) { setStatus("uploadStatus", "This MVP supports CSV files up to 2 MB.", true); return; }
  try { recordFile(await file.text(), file.name); }
  catch { setStatus("uploadStatus", "The browser could not read this file.", true); }
}

$("fileInput").addEventListener("change", event => readFile(event.target.files[0]));
$("demoButton").addEventListener("click", () => recordFile(demoCsv, "sample-sales.csv", true));
$("dropzone").addEventListener("dragover", event => { event.preventDefault(); $("dropzone").classList.add("drag"); });
$("dropzone").addEventListener("dragleave", () => $("dropzone").classList.remove("drag"));
$("dropzone").addEventListener("drop", event => {
  event.preventDefault();
  $("dropzone").classList.remove("drag");
  readFile(event.dataTransfer.files[0]);
});

function displayNumber(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(Number(value));
}

function addEvidence(query) {
  const byId = new Map(state.dataset.columns.map(column => [column.id, column.name]));
  const parts = [];
  query.projections.forEach(projection => {
    if (projection.columnId) parts.push((projection.metric || "column") + ": " + byId.get(projection.columnId));
  });
  if (query.groupById) parts.push("group: " + byId.get(query.groupById));
  query.filters.forEach(filter => parts.push("filter: " + byId.get(filter.columnId) + " " + filter.op + " " + JSON.stringify(filter.value)));
  if (!parts.length) parts.push("all " + state.profile.rowCount.toLocaleString() + " source rows");
  $("evidence").replaceChildren(...parts.map(part => html("span", "", part)));
}

function renderChart(result) {
  const values = result.results || [];
  if (!values.length || values.length > 15 || values.some(item => item.value === null || !Number.isFinite(Number(item.value)) || Number(item.value) < 0)) { $("chart").hidden = true; return; }
  const max = Math.max(1, ...values.map(item => Number(item.value)));
  $("chartTitle").textContent = result.metric + " by " + result.groupBy.name;
  $("chartBars").replaceChildren();
  values.forEach(item => {
    const row = html("button", "barrow barbutton");
    row.type = "button";
    row.setAttribute("aria-pressed", "false");
    row.setAttribute("aria-label", "Select " + item.label + ", value " + displayNumber(item.value));
    const track = html("span", "bartrack");
    const bar = html("span", "barfill");
    bar.style.width = Math.max(2, Number(item.value) / max * 100) + "%";
    track.append(bar);
    row.append(html("span", "barlabel", item.label), track, html("span", "barvalue", displayNumber(item.value)));
    row.addEventListener("click", () => {
      document.querySelectorAll(".barbutton").forEach(button => { button.classList.remove("selected"); button.setAttribute("aria-pressed", "false"); });
      row.classList.add("selected");
      row.setAttribute("aria-pressed", "true");
      $("chartSelection").textContent = item.label + " · " + displayNumber(item.value) + " " + result.metric + " · " + item.rows + " contributing rows";
    });
    $("chartBars").append(row);
  });
  $("chartSelection").textContent = "Select a group to inspect its exact value and contributing row count.";
  $("chart").hidden = false;
}

function renderTable(headers, rows) {
  const head = html("tr", "");
  headers.forEach(label => head.append(html("th", "", label)));
  $("resultHead").replaceChildren(head);
  const body = document.createDocumentFragment();
  rows.forEach(values => {
    const tr = html("tr", "");
    values.forEach(value => tr.append(html("td", "", value)));
    body.append(tr);
  });
  $("resultBody").replaceChildren(body);
  $("resultTableWrap").hidden = false;
}

function renderResult(plan, result, query = null) {
  $("resultSection").classList.add("show");
  $("resultTableWrap").hidden = true;
  $("chart").hidden = true;
  $("resultValue").textContent = "";
  $("aiExplanation").textContent = "";
  $("explanationLabel").textContent = "Grounded AI explanation";
  $("resultCopy").textContent = buildExplanation(result);
  const old = $("resultSection").querySelector(".clarify-card");
  if (old) old.remove();
  if (plan.kind === "clarify" || plan.kind === "unsupported") {
    $("resultCard").hidden = true;
    const card = html("div", "clarify-card");
    card.append(html("strong", "", plan.kind === "clarify" ? "A quick clarification" : "Try a different question"), html("span", "", result.reason));
    $("resultSection").prepend(card);
    addTrace(plan.kind === "clarify" ? "Clarify before querying" : "Safe fallback", "The request was not calculated; no query was guessed or executed.", JSON.stringify({ kind: plan.kind, reason: "[redacted]", reasonPresent: Boolean(result.reason) }));
    return;
  }
  $("resultCard").hidden = false;
  $("validatedSQL").textContent = query.sql;
  $("validatedParameters").textContent = JSON.stringify(query.parameters, null, 2);
  if (result.kind === "count") {
    $("resultValue").textContent = displayNumber(result.value) + " rows";
    renderTable(["Result", "Value"], [["Matching rows", displayNumber(result.value)], ["Rows in file", displayNumber(result.totalRows)]]);
  } else if (result.kind === "aggregate") {
    $("resultValue").textContent = displayNumber(result.value);
    renderTable(["Calculation", "Value", "Matching rows"], [[result.metric.toUpperCase() + " · " + (result.column || "rows"), displayNumber(result.value), displayNumber(result.matchedRows)]]);
  } else if (result.kind === "group") {
    renderChart(result);
    renderTable([result.groupBy.name, result.metric.toUpperCase() + " · " + (result.column || "value"), "Rows"], result.results.map(item => [item.label, displayNumber(item.value), displayNumber(item.rows)]));
  } else if (result.kind === "rows") {
    renderTable(result.headers, result.rows);
  }
  addEvidence(query);
}

function summaryForExplanation(result) {
  if (result.kind === "rows") return { kind: "rows", totalRows: result.totalRows, shownRows: result.shownRows, truncated: result.truncated };
  if (result.kind === "group") return {
    kind: "group",
    totalRows: result.totalRows,
    matchedRows: result.matchedRows,
    metric: result.metric,
    groupBy: result.groupBy.id,
    groups: result.results.map(item => ({ label: item.label, value: item.value, rows: item.rows }))
  };
  return { kind: result.kind, totalRows: result.totalRows, matchedRows: result.matchedRows, value: result.value, metric: result.metric, column: result.column };
}

$("clearHistory").addEventListener("click", async () => {
  if (!window.confirm(`Clear DataPulse history for this browser session from ${historyStore}? This cannot be undone.`)) return;
  const response = await fetch("/api/history?sessionId=" + encodeURIComponent(state.sessionId), { method: "DELETE" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) { setStatus("questionStatus", body.error || `${historyStore} could not clear this history.`, true); return; }
  renderHistory([]);
  historyStore = typeof body.store === "string" ? body.store : historyStore;
  addTrace(`${historyStore} · DELETE /api/history`, "The user confirmed clearing this browser session's saved analysis records. CSV rows were never stored.", JSON.stringify({ deleted: body.deleted, scope: "this session", store: historyStore }));
});

$("exportReceipt").addEventListener("click", downloadReceipt);

$("questionForm").addEventListener("submit", async event => {
  event.preventDefault();
  const question = $("question").value.trim();
  if (!state.dataset) { setStatus("questionStatus", "Add a CSV first, or use the sample dataset.", true); return; }
  if (!question) return;
  if (HOSTED_DEMO_MODE && (!state.isSyntheticDemo || !hostedDemoQuestions.includes(question))) {
    setStatus("questionStatus", "Hosted AI accepts only the included synthetic sample and its built-in questions. No AI request was made.", true);
    return;
  }
  $("askButton").disabled = true;
  $("askButton").textContent = "Building query…";
  setStatus("questionStatus", "Asking the configured server-side model for one safe SQL query…", false);
  $("resultSection").classList.remove("show");
  trace.length = 0;
  currentReceipt = null;
  $("exportReceipt").disabled = true;
  $("receiptStatus").textContent = "";
  const columns = state.dataset.columns.map(({ id, name, type }) => ({ id, name, type }));
  addTrace("File API · local data ready", "The uploaded file remains in this browser. The configured server-side model receives no cell values.", JSON.stringify({
    rowCount: state.profile.rowCount,
    columnIdsAndTypes: columns.map(({ id, type }) => ({ id, type })),
    rowsSent: 0
  }, null, 2));
  const plannerInput = { question, columns };
  addTrace("Planner route · POST /api/plan", "Sends the question and schema names/types to the planner route. The server checks explicitly named measures first and may stop before AI; CSV rows sent: 0.", JSON.stringify({ question: "[redacted]", questionCharacters: question.length, columnIdsAndTypes: columns.map(({ id, type }) => ({ id, type })), rowsSent: 0 }, null, 2));
  let savedPlan = { kind: "error", reason: "The planner did not return a query." };
  let result = null;
  let browserValidated = false;
  let duckDbStarted = false;
  try {
    const response = await fetch("/api/plan", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(plannerInput) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (body.attemptErrors) addTrace("AI SQL planner · validation retries", "Rejected output was not executed. Model text and SQL details are redacted.", JSON.stringify({ attempts: body.attempts, outputs: body.attemptOutputs, rejected: body.attemptErrors }, null, 2), true);
      const failure = new Error(body.error || "The AI planner could not complete this request.");
      if (typeof body.diagnosticCode === "string" && /^[a-z_]{3,40}$/.test(body.diagnosticCode)) failure.diagnosticCode = body.diagnosticCode;
      throw failure;
    }
    if (!body.preflight) {
      aiProvider = typeof body.provider === "string" ? body.provider : "Cloudflare Workers AI";
      $("aiProviderName").textContent = aiProvider;
    }
    const plan = body.plan;
    savedPlan = plan;
    if (!body.preflight && body.attemptOutputs) addTrace(`${aiProvider} · output metadata`, "The planner output is validated server-side; its text, SQL literals, and explanation are redacted.", JSON.stringify({ model: body.model, attempts: body.attempts, outputs: body.attemptOutputs }, null, 2));
    if (body.attemptErrors && body.attemptErrors.length) addTrace("AI SQL planner · validation retry", "Rejected output was not executed; the Worker retried and returned a validated query.", JSON.stringify({ attempts: body.attempts, outputs: body.attemptOutputs, rejected: body.attemptErrors }, null, 2), true);
    if (body.preflight) addTrace("Schema preflight · missing measure", "No AI call, SQL execution, or receipt creation occurred. Exact normalized column identity is required.", JSON.stringify({ preflight: body.preflight, modelCalls: 0, sqlExecuted: false, receiptCreated: false, availableColumns: body.availableColumns }, null, 2));
    const planTrace = { kind: plan.kind, attempts: Number(body.attempts ?? 0), reasonPresent: Boolean(plan.reason) };
    if (plan.kind === "query") Object.assign(planTrace, { canonicalSql: plan.executableSql, ...traceParameterInfo({ parameters: plan.parameters }) });
    if (!body.preflight) addTrace("AI output · server-validated plan", "The Worker accepted " + (plan.kind === "query" ? "one schema-checked SELECT and compiled it to canonical parameterized SQL" : "a clarification/fallback") + "; raw model content is redacted.", JSON.stringify(planTrace, null, 2));
    if (plan.kind !== "query") {
      result = { kind: plan.kind, reason: plan.reason };
      renderResult(plan, result);
      setStatus("questionStatus", body.preflight ? "No calculation was run. Choose one of the listed columns or revise the question." : plan.kind === "clarify" ? "Clarify the question, then ask again." : "Try a supported count, aggregate, grouping, or row preview.", false);
      await saveSession(plan, null, plan.kind);
      return;
    }
    const validationInput = { sql: "[redacted]", sqlCharacters: plan.sql.length, columns: columns.map(({ id, type }) => ({ id, type })) };
    const query = validateSql(plan.sql, columns);
    if (query.sql !== plan.executableSql || JSON.stringify(query.parameters) !== JSON.stringify(plan.parameters)) throw new Error("The server and browser compiled different SQL. No query was executed.");
    browserValidated = true;
    addTrace("Safety gate · validate one SELECT", "The browser independently applied the strict query grammar and checked every table/column against this uploaded schema. No query runs if validation fails.", JSON.stringify({
      input: validationInput, accepted: true, kind: query.kind, canonicalSql: query.sql, ...traceParameterInfo(query), groupById: query.groupById, limit: query.limit
    }, null, 2));
    addTrace("DuckDB-WASM · local SQL execution", "The CSV was staged in a temporary in-memory table on this device. DuckDB executed the exact validated canonical SQL shown below; no source file or dataset was changed.", JSON.stringify({
      canonicalSql: query.sql, ...traceParameterInfo(query), table: "uploaded_data", rowCount: state.profile.rowCount, columnIds: columns.map(column => column.id), cellValuesSent: 0
    }, null, 2));
    duckDbStarted = true;
    result = await runDuckDbQuery(state.dataset, query);
    renderResult(plan, result, query);
    currentReceipt = await createAnalysisReceipt({ dataset: state.dataset, profile: state.profile, planSql: plan.sql, query, result });
    $("exportReceipt").disabled = false;
    $("receiptStatus").textContent = `Receipt ${currentReceipt.receiptFingerprint.slice(7, 19)} ready · filter values are included for replay.`;
    addTrace("Observation · reproducibility receipt", "SHA-256 links the dataset fingerprint, sanitized profile, validated plan, selected columns, and deterministic result. It excludes source rows and the natural-language question.", JSON.stringify({ format: currentReceipt.format, datasetFingerprint: currentReceipt.dataset.fingerprint, receiptFingerprint: currentReceipt.receiptFingerprint, rowValuesRetained: false, questionRetained: false, filterParameterCount: currentReceipt.plan.parameters.length }));
    const summary = summaryForExplanation(result);
    addTrace("Observation · DuckDB result", "Deterministic result shape and engine output types; exact values and row labels remain in the table/chart and are not repeated in the trace.", JSON.stringify({ ...traceSummary(summary), duckDbOutputTypes: result.duckDbOutputTypes || [] }, null, 2));
    const explainPlan = { kind: "query", sql: plan.sql, reason: "" };
    const explainInput = { question, columns, plan: explainPlan, summary };
    addTrace(`${aiProvider} · POST /api/explain`, "The actual request sends the question and a deterministic summary; trace content is redacted and CSV rows sent: 0.", JSON.stringify({ question: "[redacted]", questionCharacters: question.length, columnIdsAndTypes: columns.map(({ id, type }) => ({ id, type })), summary: traceSummary(summary), rowsSent: 0 }, null, 2));
    let explanation = buildExplanation(result);
    let explainAttempts = 0;
    try {
      const explainResponse = await fetch("/api/explain", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(explainInput) });
      const explainBody = await explainResponse.json().catch(() => ({}));
      if (!explainResponse.ok) {
        if (explainBody.attemptOutputs) addTrace("AI explanation · validation retries", "Rejected text is not used. Output text, exact claims, and model content are redacted.", JSON.stringify({ attempts: explainBody.attempts, outputs: explainBody.attemptOutputs, rejected: explainBody.attemptErrors }, null, 2), true);
        throw new Error(explainBody.error || "The AI explanation did not pass validation.");
      }
      explanation = explainBody.explanation;
      explainAttempts = Number(explainBody.attempts || 1);
      aiProvider = typeof explainBody.provider === "string" ? explainBody.provider : aiProvider;
      $("aiProviderName").textContent = aiProvider;
      addTrace(`${aiProvider} · grounded explanation`, "Checked server-side: plain text, no numeric claims. The explanation text is redacted; exact values and evidence remain deterministic.", JSON.stringify({ model: explainBody.model, valid: true, attempts: explainAttempts, outputs: explainBody.attemptOutputs, content: "[redacted]" }));
    } catch (explainError) {
      $("explanationLabel").textContent = "Verified deterministic explanation";
      addTrace("AI explanation · deterministic fallback", "The AI explanation failed validation or was unavailable; the DuckDB result remains visible.", JSON.stringify({ status: "fallback", errorDetails: "[redacted]" }), true);
    }
    $("aiExplanation").textContent = explanation;
    await saveSession({ kind: "query" }, result, "complete");
    if (!$("questionStatus").classList.contains("error")) setStatus("questionStatus", "SQL validated · planner " + Number(body.attempts || 1) + " attempt(s) · explanation " + (explainAttempts || "fallback") + " · read-only.", false);
  } catch (error) {
    const message = error.message || "The safe query could not complete. Check the error and retry.";
    const diagnosticCode = typeof error.diagnosticCode === "string" && /^[a-z_]{3,40}$/.test(error.diagnosticCode) ? error.diagnosticCode : null;
    addTrace("Query error · safe stop", "Query details and provider response text are redacted. The validator and execution state show how far the request progressed.", JSON.stringify({ stage: duckDbStarted ? "duckdb" : browserValidated ? "validated" : "planner_or_validation", browserValidated, duckDbStarted, resultProduced: Boolean(result), ...(diagnosticCode ? { diagnosticCode, modelRetries: 0 } : {}), duckDbOutputShape: error.duckDbOutputShape || null, details: "[redacted]" }), true);
    setStatus("questionStatus", diagnosticCode ? `${message} Diagnostic code: ${diagnosticCode}. No SQL was run; share the code with the app owner.` : message + " You can retry the same question.", true);
    if (savedPlan.kind !== "query") await saveSession(null, null, "error");
    else if (!result) await saveSession(savedPlan, null, "error");
  } finally {
    $("askButton").disabled = false;
    $("askButton").innerHTML = "Run safe query <span aria-hidden=\"true\">→</span>";
  }
});

$("traceToggle").addEventListener("click", () => {
  const list = $("traceList");
  const open = $("traceToggle").getAttribute("aria-expanded") === "true";
  $("traceToggle").setAttribute("aria-expanded", String(!open));
  list.hidden = open;
  $("traceChevron").textContent = open ? "›" : "⌄";
});

loadHistory(true);
