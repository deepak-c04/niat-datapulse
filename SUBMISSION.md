# DataPulse — Theme 9: Data & Analytics Agents

## Problem

CSV analysis often forces people to choose between writing SQL/code themselves and trusting a black-box summary. That makes a simple question slow to answer and leaves the calculation hard to inspect.

## Solution

DataPulse reads and profiles an uploaded CSV in the browser. A server-side AI planner turns the user's question plus column names/types into a constrained read-only SQL query. DataPulse validates the model output, compiles canonical SQL with bound parameters, checks the query against the uploaded schema again, and runs it deterministically in DuckDB-WASM. The interface presents the exact validated query, a result table or interactive chart, column-level evidence, a grounded explanation, and a visible redacted run trace.

If a question names a measure that is absent from the schema, a deterministic preflight returns <code>unsupported</code>, lists available columns, and runs no AI call, SQL, or receipt creation. It never silently substitutes a similar name. Ambiguous requests can ask for clarification. Unsafe or unsupported output is rejected. No generated code executes, no mutation query is accepted, and the original CSV is not changed.

## Agents, tools, and AI

- **CSV File API and profiler:** reads, parses, type-checks, profiles, and previews the selected CSV on the device.
- **Server-side SQL planner:** the previous Cloudflare Workers AI route is inactive. A new Vercel Node Function adapter uses AI SDK with the exact <code>nvidia/nemotron-3.5-lightning-free</code> model and hard <code>nvidia</code> provider allowlist, with no fallback model/provider and no stored Gateway key. The local demo uses real Ollama inference with pinned <code>qwen3.5:9b</code> at <code>http://127.0.0.1:11434/api/chat</code>; the endpoint is fixed to loopback.
- **SQL safety gate:** checks one <code>SELECT</code> against a closed grammar and the uploaded schema, then rebuilds the query with bound values. The original model SQL is never executed.
- **DuckDB-WASM:** a separate deterministic tool runs the validated query over a temporary in-memory table in the browser.
- **AI explanation:** receives the question, schema, and computed summary, not raw rows. Output is checked for invented numeric claims and retried once if rejected.
- **Persistent history:** the inactive Cloudflare path uses D1; the Vercel implementation uses Neon Postgres; the verified local demo uses SQLite. All history stores bounded metadata only: query kind, IDs/types, status, row counts, and aggregate metadata. No store saves CSV rows, previews, question text, raw SQL, or filter literals.

## Trace and recovery

The UI shows the file/profile result, actual planning request shape, redacted model output metadata, server validation and canonical SQL, browser validation, DuckDB execution, deterministic result shape, explanation validation, and history write/read observations. Questions, original model content, SQL filter literals, and row values are redacted from the trace.

The planner and explanation each retry at most once. The planner rejects unsafe SQL and can send a bounded correction prompt. The explanation is accepted only if it follows the result summary; otherwise it retries once and then uses a deterministic fallback. There are no write or delete SQL tools.

## Demo video

- **Current video:** [demo/datapulse-live-demo.mp4](demo/datapulse-live-demo.mp4), 207.566667 seconds (3:27.57), H.264, 1920×1080, 30 fps, silent, no audio stream.
- **Capture:** an isolated headless Chrome page-only CDP screencast. The live interaction ran 201.56 seconds and yielded 379 captured page frames before constant-frame-rate encoding. It shows the included synthetic sample button, 12-row/5-column profile, exact-column Profit refusal, Revenue suggestion, real loopback Ollama planning, validated SQL, DuckDB result and local history, receipt download, and replay-verification report.
- **Isolation and errors:** browser requests were limited to the loopback app and local Ollama; the capture logged zero blocked non-loopback hosts and zero page errors. No desktop, unrelated window, narration, or soundtrack appears.
- **Closing verification page:** a temporary route in the recording copy displays the actual CLI verifier result after the downloaded receipt was replayed. That page and route are not app features or hosted services.
- **Prior recordings:** [demo/datapulse-demo.mp4](demo/datapulse-demo.mp4) and [demo/datapulse-reproducibility-demo.mp4](demo/datapulse-reproducibility-demo.mp4) are preserved unchanged and are not the current submission video.
- **Service status:** the public production app is [https://datapulse-pied.vercel.app](https://datapulse-pied.vercel.app). Its page and synthetic sample profile load; Neon sanitized history write/read is verified. The hosted planner returned HTTP 503 for the one fixed synthetic question, so hosted inference is not claimed as working. The submitted video demonstrates the successful local Ollama + browser DuckDB-WASM + SQLite flow. The prior Cloudflare Worker was removed; its D1 database was left untouched.
- **Timed walkthrough:** [demo/demo-script.md](demo/demo-script.md).

## Architecture

See [docs/architecture.md](docs/architecture.md) for the component diagram and trust boundaries.

## Verification evidence

### Browser flow

Verified on 2026-12-08 using the included 12-row, 5-column synthetic sales sample in an isolated recording copy with its own new SQLite database. The pre-existing demo database was not cleared or modified.

- **Unsupported “Profit” question:** the UI listed <code>Region</code>, <code>Revenue</code>, <code>Orders</code>, <code>Month</code>, and <code>Channel</code>. The visible trace showed <code>modelCalls: 0</code>, <code>sqlExecuted: false</code>, and <code>receiptCreated: false</code>; the plan was unsupported, with no SQL executed or receipt created.
- **Valid “average Revenue” question:** real local Ollama <code>qwen3.5:9b</code> produced a schema-valid plan on attempt 1 and a grounded explanation on attempt 1. The accepted canonical SQL was <code>SELECT AVG(c1) AS value, COUNT(*) AS row_count FROM uploaded_data</code>.
- **Deterministic result:** browser DuckDB-WASM returned an average of <code>13191.666666666666</code> over 12 matching rows; the UI displayed <code>13,191.67</code>. The actual Arrow output included an <code>Int32Array</code> row-count value with length 2 and byte length 8; the conversion fix normalizes that output shape.
- **History:** a persistent local SQLite record was written with query kind, status, row counts, column IDs/types, and aggregate metadata. The visible trace reported <code>rowsSent: 0</code>; question text, CSV cells, SQL, filter values, and row previews were not stored.
- **Receipt:** the browser exported a 2,119-byte receipt with fingerprint <code>sha256:728013cd1d4b8119da202328889aedfb4d118e7f87042f7a7884b7fa14463ed3</code>. The download replayed successfully against <code>demo/sample-sales.csv</code>.

The actual verifier output was:

    Verified sha256:728013cd1d4b8119da202328889aedfb4d118e7f87042f7a7884b7fa14463ed3
    Dataset: 12 rows, 5 columns; DuckDB-WASM 1.11.0
    Replay completed locally: 0 model requests, 0 network requests, 0 files written.

### Automated checks

<code>npm test</code> passed **57/57** tests (0 failed, 0 skipped). The script ran <code>npm run build</code> first, building Worker modules, local demo assets, DuckDB WASM assets, and the isolated Vercel static bundle. Tests include CSV profiling and hostile headers; prompt-injection text; SQL writes, mutation, extra statements, unknown tables/columns, and quote/injection edge cases; exact-column preflight; DuckDB Arrow typed-array conversion; sanitized history persistence across reopen; receipt determinism, privacy, and altered-data rejection; a real local DuckDB-WASM receipt replay; the hosted sample/question policy; hard NVIDIA provider pin/no fallback; bounded provider diagnostic codes/no provider retry; prompt/output and request quota limits; mocked Neon persistence/migration; and Vercel entrypoint routing. No test sent an external model request or connected to live Neon.

### Video checks

<code>ffprobe</code> reports H.264, 1920×1080, 30 fps, 6,227 frames, <code>yuv420p</code>, and exactly 207.566667 seconds, with no audio stream. A full <code>ffmpeg -v error -i demo/datapulse-live-demo.mp4 -f null -</code> decode exited 0 without errors. I inspected extracted frames at 1s, 35s, 70s, 125s, 160s, and 207s: opening page, loaded profile, Profit refusal, Revenue result/SQL, saved-history/receipt state, and final replay-verification page. The live capture log reports 201.56 seconds, 379 page frames, 0 page errors, and 0 blocked non-loopback hosts.

The local receipt replay above confirms the receipt file matches the same synthetic CSV. It does not establish a hosted service or live hosted model call.

## Judge pack

### 30-second pitch

DataPulse lets people ask questions of CSVs without handing the calculation to a black box. It profiles the file locally, asks AI for one bounded read-only query, validates it twice, and runs it in browser DuckDB. The result comes with visible SQL, column evidence, and an exportable SHA-256 receipt that can be replayed offline. In the recorded demo, an unsupported Profit field is rejected before AI, while a valid Revenue average is reproduced deterministically by DuckDB. The production site is live, but its single synthetic AI smoke returned HTTP 503; the demonstrated AI path is real local Ollama.

### 3-minute demo path

- **0:00–0:25:** Load the built-in sample and show the 12×5 profile; say that rows stay in this browser.
- **0:25–0:55:** Ask for average Profit. Show the available columns and the zero-call/zero-SQL/zero-receipt preflight.
- **0:55–1:35:** Ask for average Revenue. Show the loopback Ollama planner metadata, canonical SQL, and browser SQL safety check.
- **1:35–2:15:** Show DuckDB-WASM execution and the <code>13,191.67</code> result over 12 rows with the exact SQL.
- **2:15–3:00:** Show sanitized SQLite history, download the receipt, and report the successful local verifier output and no-network replay boundary.

### Three differentiators

1. **Semantic safety before inference:** a missing measure such as Profit stops before AI, SQL, or receipt creation and lists the exact schema names. The included-fixture regression and live browser trace both show this path.
2. **Offline reproducibility:** the receipt binds the dataset fingerprint, schema/profile, query plan, column identity, engine release, and result. The local verifier reproduces the Revenue result and rejects a changed source file/header; automated tests cover determinism and altered data.
3. **Visible, bounded tool chain:** the trace shows real local model metadata, server and browser validation, DuckDB execution, and sanitized history while keeping CSV rows local. The hosted adapter is separately restricted to a pinned provider and synthetic fixture. A live hosted planner request was attempted with only the canned sample question and returned 503; no hosted AI success is claimed.

### Two likely judge questions

**Is this actually AI, or is the result canned?**

The recorded Revenue plan and explanation came from local Ollama <code>qwen3.5:9b</code> with one attempt each. DuckDB, not the model, calculates the number. The Vercel site is deployed and its Neon history is live, but the hosted planner request returned 503; Vercel logs did not expose the provider-specific cause. The NVIDIA provider is hard-pinned with no fallback.

**Does the receipt prove the source data is private or tamper-proof?**

No. The SHA-256 fingerprint verifies identity against the supplied file and the local replay checks the computed result; it is not encryption and cannot prevent someone from editing a receipt. Receipt exports can include bound filter values, so those values should be reviewed before sharing. The local verifier makes no network or model request.

## Vercel / Neon implementation and deployment status

The public production app is [https://datapulse-pied.vercel.app](https://datapulse-pied.vercel.app). Vercel project settings use root <code>.</code>, Node.js 24.x, <code>npm run build</code>, and output <code>dist/vercel</code>. Standard Protection gates generated deployment URLs; the production alias is anonymous and public. Vercel project inspection reports Git Repository: Not connected, so this deployment was made with the Vercel CLI and a push will not automatically deploy.

The implementation adds Vercel Node Functions for <code>/api/plan</code>, <code>/api/explain</code>, <code>/api/history</code>, and <code>/api/health</code>, a Postgres-compatible history adapter, global quota buckets, an idempotent Neon migration, and build output at <code>dist/vercel</code>. It requires <code>DATABASE_URL</code> as a hidden Production Secret; AI authentication uses Vercel OIDC. It rejects a set <code>AI_GATEWAY_API_KEY</code>, rejects other providers, disables SDK retries, and enforces 60 API calls/minute + 1,000/day and 6 model calls/minute + 40/day globally in Neon.

Hosted use is demo-only. Its UI disables uploads and free-text questions, displays the NVIDIA prompt/output logging notice before input, and offers only the three canned questions on the included synthetic sales file. The backend independently rejects other schemas, questions, plans, and summaries before invoking AI. The current [NVIDIA model page](https://vercel.com/ai-gateway/models/nvidia/nemotron-3.5-lightning-free) lists the endpoint as Free but says NVIDIA logs prompt/output data for product improvement, bars sensitive input, and marks it for trial use rather than production/business-critical use. No arbitrary uploaded schema, question, or result is sent to hosted inference.

On 2026-12-08, the production alias and static browser assets returned HTTP 200 anonymously; the protected generated deployment URL returned HTTP 302. The health endpoint reported configuration present. The browser loaded the bundled sample as 12 rows × 5 columns with no page errors. Neon migration applied four idempotent statements; one sanitized synthetic aggregate record was written and read back with <code>rowsSent: 0</code>. The only live AI smoke used “What is the average Revenue?” and the fixed five-column sample schema; <code>/api/plan</code> returned HTTP 503 with “The AI SQL planner is temporarily unavailable.” The function log recorded HTTP 503 but no provider-specific error code. Commit <code>506f6fb</code> is now deployed; its health endpoint confirms the OIDC header is present and its UI returns a safe provider category without retrying if inference fails. No post-deployment AI request was made, so the live inference cause and success remain unverified. No fallback route is enabled.

The database is an unclaimed Neon Claimable project with a documented 72-hour expiry and limits of 100 MB storage and 1 GB transfer; its current expiry is <code>2026-12-11T14:13:51.520Z</code>. Claiming it rotates credentials. The hosted model is currently listed as Free, but NVIDIA logs prompts and outputs, prohibits personal/confidential/sensitive input, and marks the endpoint for trial use rather than production or business-critical systems. Only the synthetic question/schema was sent. No paid plan, top-up, payment method, account-wide budget, or spend policy was changed. Tests use mock providers and databases; they do not establish live model availability.

## Attribution and reuse

DataPulse’s original application code is MIT-licensed. DuckDB-WASM is pinned to version 1.11.0 and distributed with MPL-2.0 notices; the package metadata disagreement is recorded and handled conservatively. DuckDB, SQLGlot, and WrenAI were audited, but no code, assets, or prompts were copied. See [docs/research-foundations.md](docs/research-foundations.md) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Limitations

The MVP accepts CSV only, bounded to 2 MB, 25,000 rows, 40 columns, a short read-only SQL grammar, 20 preview rows, and 15 grouped results. It does not support joins, CTEs, subqueries, <code>OR</code>, arbitrary functions, or writes. Type inference uses lexical patterns and can classify mixed columns as text. The explanation can be declined by grounding checks. The hosted UI accepts only the included synthetic sample and three canned questions; live hosted planning was last observed returning 503. The current deployment now reports a safe diagnostic category without repeating provider failures, but hosted inference has not been retested. The current Neon Claimable database expires on 2026-12-11 unless claimed by the user. The recording demonstrates the local AI path, not successful hosted inference.
