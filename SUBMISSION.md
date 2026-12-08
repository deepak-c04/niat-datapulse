# DataPulse — Theme 9: Data & Analytics Agents

## Problem

CSV analysis often forces people to choose between writing SQL/code themselves and trusting a black-box summary. That makes a simple question slow to answer and leaves the calculation hard to inspect.

## Solution

DataPulse reads and profiles an uploaded CSV in the browser. A server-side AI planner turns the user's question plus column names/types into a constrained read-only SQL query. DataPulse validates the model output, compiles canonical SQL with bound parameters, checks the query against the uploaded schema again, and runs it deterministically in DuckDB-WASM. The interface presents the exact validated query, a result table or interactive chart, column-level evidence, a grounded explanation, and a visible redacted run trace.

Ambiguous requests can ask for clarification. Unsafe or unsupported output is rejected. No generated code executes, no mutation query is accepted, and the original CSV is not changed.

## Agents, tools, and AI

- **CSV File API and profiler:** reads, parses, type-checks, profiles, and previews the selected CSV on the device.
- **Server-side SQL planner:** the Cloudflare production adapter uses Workers AI. The local demo uses real Ollama inference with the pinned `qwen3.5:9b` model at `http://127.0.0.1:11434/api/chat`. The local adapter fixes the endpoint and cannot be configured to send the question elsewhere.
- **SQL safety gate:** checks one `SELECT` against a closed grammar and the uploaded schema; rebuilds the query with bound values. The original model SQL is never executed.
- **DuckDB-WASM:** a separate deterministic tool runs the validated query over a temporary in-memory table in the browser.
- **AI explanation:** receives the question, schema, and computed summary, not raw rows. Output is checked for invented numeric claims and retried once if rejected.
- **Persistent history:** production uses D1; the verified local demo uses SQLite. The database stores bounded sanitized metadata only: query kind, IDs/types, status, row counts, and scalar aggregate metadata. It stores no CSV rows, previews, question text, raw SQL, or filter literals.

## Trace and recovery

The UI shows the file/profile result, actual planning request shape, redacted model output metadata, server validation and canonical SQL, browser validation, DuckDB execution, deterministic result shape, explanation validation, and history write/read observations. Questions, original model content, SQL filter literals, and row values are redacted from the trace.

The planner and explanation each retry at most once. The planner rejects unsafe SQL and can send a bounded correction prompt. The explanation is accepted only if it follows the result summary; otherwise it retries once and then uses a deterministic fallback. There are no write or delete SQL tools.

## Demo

- **Video:** [`demo/datapulse-demo.mp4`](demo/datapulse-demo.mp4) (4:00 page-only Chrome recording with matched narration; 240.000 seconds)
- **Timed narration and action script:** [`demo/demo-script.md`](demo/demo-script.md)
- **Provider and deployment disclosure:** the recording uses local Ollama, browser DuckDB-WASM, and file-backed SQLite. No hosted app is deployed. The previous Cloudflare Worker was removed after its `standard` usage model raised a potential-cost concern and billing status remained ambiguous.

## Architecture

See [`docs/architecture.md`](docs/architecture.md) for the component diagram and trust boundaries.

## Verification evidence

### Current local run

Verified on 2026-12-08 using the bundled 12-row, 5-column sales CSV and local Ollama `qwen3.5:9b`:

- Planner returned a valid plan on attempt 1.
- Canonical query: `SELECT AVG(c1) AS value, COUNT(*) AS row_count FROM uploaded_data`.
- DuckDB-WASM returned an average of `13191.666666666666` across 12 matching rows; the UI displayed `13,191.67`.
- The observed Arrow result contained a numeric average and an `Int32Array` row-count value with length 2 and byte length 8. DataPulse now safely normalizes that scalar shape; a focused regression test covers it.
- The server-side explanation passed its grounding checks, and the local SQLite history write succeeded. The visible history record contains no question, SQL, filter literals, CSV cells, or row preview.
- The UI trace reported `rowsSent: 0` for planning, explanation, SQL execution, and history storage.

This is evidence for the loopback Ollama + local DuckDB-WASM + local SQLite path. It does not represent a hosted deployment.

### Automated checks

`npm test` passed **27/27** tests. This includes SQL mutation, extra-statement, comment, unknown-table/column, and unsafe-function rejection; bound-literal injection tests; Arrow typed-array conversion; planner retry and redaction; explanation behavior; D1-style history persistence across requests and SQLite reopen; build and packaged WASM checks. `node --check` passed for the local demo, app, and Worker source; `git diff --check` passed.

The final demo MP4 is 1920×1200 H.264 at 30 fps with AAC audio. `ffprobe` reports an exact 240.000-second duration; a full `ffmpeg -v warning` decode exited 0 with no warnings. Inspected frames at 0:00, 2:00, and 3:59.5 show the DataPulse start page and the completed query with saved SQLite history, without desktop overlays.

Responsive browser verification in headless Chrome at 1440×960 and 390×844 found no horizontal overflow and no page or console errors.

### Earlier Cloudflare evidence and current limitation

Before removal, Cloudflare Worker version `ddd314a3-e0f7-4455-86d4-f7120b319997` completed a real Workers AI → validated SQL → DuckDB result → D1 history sample for the average Revenue question. The result was `13191.666666666666` over 12 rows, and a later page reload showed the saved D1 record.

A later live version, `a524fe7e-6a70-4707-9412-eee95363a553`, failed when converting DuckDB's Arrow typed-array aggregate result. The conversion fix and regression test now pass in the local browser path described above. The live fix was not redeployed or rechecked: the account and Worker `usage_model` were `standard`, the subscription lookup was inconclusive, and the Worker was removed to avoid potential paid usage. The `datapulse-history` D1 database remains untouched. The former address `https://datapulse.laxmideepakc.workers.dev` is inactive; there is no current hosted deployment URL.

## Setup

See [`README.md`](README.md). The demo requires Node.js, Ollama with `qwen3.5:9b` installed, and a local browser. It uses no API key.

## Attribution and reuse

DataPulse's original application code is MIT-licensed. The DuckDB-WASM dependency is version-pinned at 1.11.0 and distributed with MPL-2.0 notices. License metadata disagreement with the tagged package manifest is recorded and handled conservatively. DuckDB, SQLGlot, and WrenAI were audited; no source, prompts, or assets were copied from them. SQLGlot and WrenAI are not runtime dependencies. See [`docs/research-foundations.md`](docs/research-foundations.md) and [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

## Limitations

The MVP accepts CSV only and is bounded to 2 MB, 25,000 rows, 40 columns, a short allowlisted SQL grammar, 20 preview rows, and 15 grouped results. It does not support joins, CTEs, subqueries, `OR`, arbitrary SQL functions, or writes. Type inference is based on sampled lexical patterns across the current file and can classify mixed columns as text. The explanation can be declined by the grounding checks. The submitted demo runs locally; hosting is blocked on verifying a genuinely no-cost Cloudflare usage configuration.
