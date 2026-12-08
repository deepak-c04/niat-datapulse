# DataPulse demo script (about 4:00)

**Recording disclosure:** this is a local demonstration. AI inference runs through Ollama `qwen3.5:9b` at `127.0.0.1:11434`; query execution runs in browser DuckDB-WASM; history uses local SQLite. No Cloudflare Worker is currently deployed.

## 0:00–0:30 — Problem and promise

**On screen:** DataPulse start page.

**Narration:** “A CSV can hold the answer to a business question, but getting that answer usually means writing a query or trusting a summary you cannot inspect. DataPulse makes the calculation visible. It profiles a CSV on your device, asks an AI planner for one bounded read-only query, and lets DuckDB calculate the result. You can see the SQL, the table or chart, the evidence, and each step the app took.”

## 0:30–1:00 — Load and profile the included sample

**On screen:** click **Try a sample dataset**; show row/column counts, inferred types, missing cells, and preview.

**Narration:** “I’m loading DataPulse’s included synthetic sample with the sample button. No file picker or upload request is involved. The app parses the sample locally and shows twelve rows and five columns. It identifies Region and Channel as text, Revenue and Orders as numbers, and Month as a date. The profile shows missing values and the preview stays in this browser. The original cell values do not go to the planner.”

## 1:00–1:35 — Ask a natural-language question

**On screen:** enter “What is the average Revenue?” and run the query. Show planner call and one-attempt accepted result.

**Narration:** “The question is, ‘What is the average Revenue?’ The server-side planner receives the question plus column names and types. In this recording it is the local Ollama adapter, pinned to loopback. The returned SQL is treated as untrusted text. The server checks it against the schema, compiles canonical SQL with bound parameters, and the browser independently checks it again. Only one safe SELECT can reach DuckDB.”

## 1:35–2:15 — Inspect query and deterministic result

**On screen:** expand Exact validated SQL, highlight the canonical query; show result and table.

**Narration:** “The exact validated query is `SELECT AVG(c1) AS value, COUNT(*) AS row_count FROM uploaded_data`. DuckDB executes that prepared query against a temporary in-memory table. It returns an average of thirteen thousand one hundred ninety-one point six seven across twelve matching rows. The result is deterministic; the AI does not calculate or invent the number.”

## 2:15–2:50 — Explanation and trace

**On screen:** highlight explanation, trace entries for model metadata, validation, DuckDB result shape, and history save.

**Narration:** “The explanation model receives only the question, schema, and computed summary. A grounding check rejects unsupported numbers or vague claims. The trace shows the real tool calls and observations, while it redacts question text, raw model content, SQL literals, and row values. Here it also records that no CSV cells were sent to the model.”

## 2:50–3:20 — Persistent history and privacy

**On screen:** show the Recent runs card and saved aggregate record.

**Narration:** “The completed analysis is saved to the local SQLite database. The session record has query kind, column IDs and types, status, row counts, and the aggregate summary. It does not contain the question, raw SQL, filter values, or uploaded rows. This local mode is labeled in the footer and in the history card.”

## 3:20–4:00 — Safety, limits, and deployment status

**On screen:** return to the result and show local provider label.

**Narration:** “DataPulse rejects mutations, extra statements, unknown columns and tables, comments, joins, and arbitrary functions. Ambiguous requests can ask for clarification, and model errors receive one bounded retry. This MVP handles CSV files up to two megabytes, twenty-five thousand rows, and forty columns. There is no hosted app in this submission: the previous Worker used a standard account model with an uncertain billing state, so it was removed. The recording demonstrates the real local AI, DuckDB, and SQLite path.”
