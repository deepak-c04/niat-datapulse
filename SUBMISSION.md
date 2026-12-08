# DataPulse — Theme 9: Data & Analytics Agents

## Problem

CSV analysis often forces people to choose between writing SQL/code themselves and trusting a black-box summary. That makes a simple question slow to answer and leaves the calculation hard to inspect.

## Solution

DataPulse reads and profiles an uploaded CSV in the browser. A server-side AI planner turns the user's question plus column names/types into a constrained read-only SQL query. DataPulse validates the model output, compiles canonical SQL with bound parameters, checks the query against the uploaded schema again, and runs it deterministically in DuckDB-WASM. The interface presents the exact validated query, a result table or interactive chart, column-level evidence, a grounded explanation, and a visible redacted run trace.

Ambiguous requests can ask for clarification. Unsafe or unsupported output is rejected. No generated code executes, no mutation query is accepted, and the original CSV is not changed.

## Agents, tools, and AI

- **CSV File API and profiler:** reads, parses, type-checks, profiles, and previews the selected CSV on the device.
- **Server-side SQL planner:** the existing Cloudflare Workers AI route is inactive. A new Vercel Node Function adapter uses AI SDK with the exact `nvidia/nemotron-3.5-lightning-free` model and the hard `nvidia` provider allowlist, with no fallback model/provider and no stored Gateway key. The local demo uses real Ollama inference with the pinned `qwen3.5:9b` model at `http://127.0.0.1:11434/api/chat`; its endpoint is fixed to loopback.
- **SQL safety gate:** checks one `SELECT` against a closed grammar and the uploaded schema; rebuilds the query with bound values. The original model SQL is never executed.
- **DuckDB-WASM:** a separate deterministic tool runs the validated query over a temporary in-memory table in the browser.
- **AI explanation:** receives the question, schema, and computed summary, not raw rows. Output is checked for invented numeric claims and retried once if rejected.
- **Persistent history:** the inactive Cloudflare path uses D1; the Vercel implementation uses Neon Postgres; the verified local demo uses SQLite. The Vercel migration adds sanitized history and shared request-budget tables. All history stores bounded metadata only: query kind, IDs/types, status, row counts, and aggregate metadata. No store saves CSV rows, previews, question text, raw SQL, or filter literals.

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

`npm test` passed **41/41** tests on branch `codex/vercel-neon-ai-gateway`. The command runs `npm run build` first, which creates the original local/Worker artifacts and an isolated `dist/vercel` output. The suite covers CSV profiling; mutation, injection, unknown schema and SQL rejection; Arrow typed-array conversion; bounded retries and redaction; SQLite reopen persistence; hosted sample/question allowlisting; pinned model/provider and no fallback; prompt/output caps; no-network missing-config behavior; shared minute/day quota; mock Neon parameterization, sanitized persistence, failure handling, and repeatable migration; the hosted static bundle; and Vercel function entrypoint routing. No test sends an AI request or reaches a real Neon database.

## Vercel / Neon implementation and deployment status

The new implementation adds Vercel Node Functions for `/api/plan`, `/api/explain`, `/api/history`, and `/api/health`, a Postgres-compatible history adapter, global quota buckets, an idempotent `migrations/0003_vercel_neon.sql`, and a build output at `dist/vercel`. The exact project settings and migration steps are in [`README.md`](README.md). The code requires `DATABASE_URL` for Neon; AI authentication is expected from Vercel OIDC. It rejects a set `AI_GATEWAY_API_KEY`, rejects other providers, disables SDK retries, and enforces 60 API calls/minute + 1,000/day and 6 model calls/minute + 40/day globally in Neon.

The hosted app is demo-only. Its UI disables uploads and free-text questions, displays the NVIDIA prompt/output logging notice before input, and offers only the three canned questions on the included synthetic sales file. The backend independently rejects other schemas/questions/plans/summaries before invoking AI and accepts only deterministic result summaries for that fixture. The current official [model page](https://vercel.com/ai-gateway/models/nvidia/nemotron-3.5-lightning-free) lists the endpoint as Free but says NVIDIA logs all prompt/output data for product improvement, bars sensitive input, and marks it for trial use rather than production/business-critical use. The adapter therefore never sends arbitrary uploaded schemas, questions, or results to hosted inference. Full custom CSV analysis remains in the local Ollama demo.

No Vercel project or Neon database has been created, no migration has been run against a live database, no AI Gateway request has been sent, and no hosted URL exists. The new adapter tests use injected mock clients and do not establish live deployment or live inference. The AI Gateway dashboard showed no team spend budget or usage, and free credit was inactive at review; account-wide settings, billing, and spend controls were not changed.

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

The MVP accepts CSV only and is bounded to 2 MB, 25,000 rows, 40 columns, a short allowlisted SQL grammar, 20 preview rows, and 15 grouped results. It does not support joins, CTEs, subqueries, `OR`, arbitrary SQL functions, or writes. Type inference is based on sampled lexical patterns across the current file and can classify mixed columns as text. The explanation can be declined by the grounding checks. The submitted demo runs locally; the Vercel/Neon adapter is implementation-only and remains un-deployed pending resource review.
