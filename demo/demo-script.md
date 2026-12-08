# DataPulse live demo walkthrough (3:27)

## Recording facts

The current video is a silent, page-only CDP screencast from isolated headless Chrome at 1920×1080. The H.264 MP4 is 207.566667 seconds at 30 fps with no audio. The live interaction ran 201.56 seconds and produced 379 captured page frames before constant-frame-rate encoding. The capture uses only the included synthetic CSV, the fixed loopback Ollama adapter with <code>qwen3.5:9b</code>, browser DuckDB-WASM, and a fresh SQLite file in a separate recording copy. Browser HTTP requests were restricted to the loopback app and Ollama; none to other hosts were attempted. No desktop, other app, narration, or soundtrack appears.

The user clicks **Try a sample dataset**. This loads the included fixture; it is not presented as a file upload. The ending report is a temporary route in the recording copy that summarizes the actual receipt replay CLI output. It is not part of the shipped app or a hosted service.

## Timed walkthrough

### 0:00–0:12 — Opening

**On screen:** DataPulse start page, privacy boundary, and empty local history.

**What it demonstrates:** local-only CSV handling and the visible run-trace area.

### 0:12–0:31 — Load the synthetic sample

**On screen:** click **Try a sample dataset**, then the 12-row, 5-column profile.

**What it demonstrates:** the browser file tool reads and profiles the bundled fixture locally. No file picker or remote upload is used.

### 0:31–0:47 — Inspect the schema

**On screen:** inferred types, missing-cell count, column names, first five preview rows.

**What it demonstrates:** the application shows its data evidence before planning.

### 0:47–1:21 — Refuse an unsupported measure

**On screen:** enter “What is the average Profit?” and run it; inspect the preflight trace.

**What it demonstrates:** the exact available columns are listed. The trace reports <code>modelCalls: 0</code>, <code>sqlExecuted: false</code>, and <code>receiptCreated: false</code>. No AI request, SQL execution, or receipt creation occurs; DataPulse does not substitute Revenue for Profit.

### 1:21–1:49 — Plan a supported Revenue question

**On screen:** choose the visible **What is the average Revenue?** suggestion and run it. The real local planner returns a plan; the browser revalidates it.

**What it demonstrates:** loopback Ollama <code>qwen3.5:9b</code> returns a schema-valid plan on attempt one. Canonical SQL is <code>SELECT AVG(c1) AS value, COUNT(*) AS row_count FROM uploaded_data</code>. Trace text is redacted.

### 1:49–2:26 — Show the calculation and receipt

**On screen:** navigate through the deterministic result, exact SQL, evidence, tool trace, sanitized SQLite history, and receipt download control.

**What it demonstrates:** DuckDB-WASM computes <code>13,191.67</code> across 12 rows. The explanation follows the result summary; it does not calculate the value. The local history retains bounded metadata only.

### 2:26–2:35 — Export and replay

**On screen:** click **Download reproducibility receipt**. The local recording runner replays the downloaded JSON against the same fixture with <code>npm run verify:receipt</code>.

**What it demonstrates:** the output confirms the dataset fingerprint and deterministic replay; verification makes no model or network request.

### 2:35–3:27 — Verify the receipt

**On screen:** the recording-copy report shows the receipt fingerprint, 12-row/5-column dataset, DuckDB-WASM 1.11.0, and actual verifier output.

**What it demonstrates:** offline replay completed with zero model requests, zero network requests, and zero files written. The report page is not a product route.

## Ready-to-speak narration (about 3½ minutes)

This script follows the current silent 3:27 recording. Read it at a comfortable pace while the matching screen actions play; leave the short pauses at each transition. The recording itself remains silent.

### 0:00–0:12 — Opening

“Spreadsheet answers are easy to produce and hard to audit. DataPulse makes the calculation visible. You can ask a question in plain English, inspect the read-only query, and replay a receipt of the result.”

### 0:12–0:31 — Load the sample

“I’m loading DataPulse’s included synthetic sales sample. This is the sample button, not a file upload. The CSV is parsed in this browser, and its rows stay here while the application profiles the columns.”

### 0:31–0:47 — Show the schema

“The profile shows twelve rows and five columns, along with inferred types, missing cells, and a small local preview. This evidence is available before the planner runs, so we can check whether the question matches the data.”

### 0:47–1:21 — Refuse Profit

“First I’ll ask for average Profit. Profit is not a column in this file. DataPulse checks the schema before calling AI, then explains that the available measure is Revenue. The trace confirms zero model calls, no SQL execution, and no receipt. It does not silently replace Profit with another column.”

### 1:21–1:49 — Plan Revenue

“Now I’ll choose the suggested average Revenue question. The local planner uses Ollama with the pinned Qwen model and receives the question and schema, not the CSV rows. It proposes a bounded SELECT. DataPulse validates the plan against the known columns and shows the canonical SQL before the calculation.”

### 1:49–2:26 — Inspect the result

“DuckDB-WASM runs the validated query in a temporary in-browser database. DuckDB—not the language model—computes the average: thirteen thousand one hundred ninety-one point sixty-seven across twelve rows. The page shows the SQL, result, column evidence, and a grounded explanation. Local history keeps only sanitized metadata, not row values or the question.”

### 2:26–2:35 — Export

“I’ll download the reproducibility receipt. It records a dataset fingerprint, sanitized profile, validated plan, and computed result. Review any filter values before sharing a receipt.”

### 2:35–3:27 — Replay and close

“The verifier now replays that receipt against the same included CSV using DuckDB-WASM. It confirms the fingerprint and result without calling a model or sending a network request. A hash is an integrity check, not encryption, but the replay makes this calculation independently checkable.”

“This video demonstrates the verified local AI path. The public Vercel sample page is live, but its hosted planner currently returns HTTP 503, so I’m not presenting hosted inference as working. The hosted page accepts only the synthetic sample and displays its data-handling notice.”

## Reliable three-minute judge path

- Load the sample and show the profile.
- Ask for average Profit; point out the zero-call refusal.
- Select average Revenue; point out the local Ollama model and canonical SQL.
- Show the DuckDB result, saved sanitized history, and receipt download.
- End with the receipt fingerprint and offline replay evidence.

## 30-second pitch

DataPulse lets people ask questions of CSVs without handing the calculation to a black box. It profiles the file locally, asks AI for one bounded read-only query, validates it twice, and runs it in browser DuckDB. The result comes with visible SQL, column evidence, and an exportable SHA-256 receipt that can be replayed offline. In the demo, an unsupported Profit field is rejected before AI, while a valid Revenue average is reproduced deterministically. The public Vercel page is live, but its hosted planner returned HTTP 503; the demonstrated AI path is real local Ollama.

## Two likely judge questions

**Is this actually AI, or is the result canned?**

The recorded Revenue plan and explanation came from local Ollama <code>qwen3.5:9b</code>, one attempt each. DuckDB calculates the number. The Vercel/Neon adapter is deployed with a hard-pinned NVIDIA route, but its one synthetic planner smoke returned HTTP 503; no hosted AI success is claimed.

**Does the receipt prove the source data is private or tamper-proof?**

No. The SHA-256 fingerprint checks file identity during replay; it is not encryption and cannot prevent someone editing a receipt. An export can include bound filter values, so review those before sharing. The verifier makes no network or model request.

## Limitations

The app supports bounded CSV files and a deliberately small SELECT grammar. It does not support joins, CTEs, subqueries, arbitrary functions, or writes. The hosted UI is restricted to the bundled sample and three questions; hosted planning currently returns HTTP 503. The final receipt-report page is a local recording aid, not an app feature.
