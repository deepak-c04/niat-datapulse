# DataPulse

DataPulse profiles a CSV in the browser, turns a natural-language question into one constrained read-only SQL query, executes that query with DuckDB-WASM, and explains the deterministic result. The exact validated SQL, result table or chart, column evidence, and a redacted step-by-step trace stay visible.

## Release status

- **Local demo:** verified with real Ollama inference, browser DuckDB-WASM execution, and persistent local SQLite history.
- **Automated checks:** `npm test` passed 41/41 tests and built both outputs, including the isolated Vercel static bundle.
- **Hosted app:** not deployed. The prior Cloudflare Worker was removed after its `standard` usage model presented a possible paid-use risk and the account billing state could not be confirmed. The old Worker address is inactive. The separate `datapulse-history` D1 database was left untouched.
- **Vercel adapter:** implementation-only branch; no Vercel project or Neon database was created, no migration was applied to a live database, no AI Gateway request was sent, and no hosted deployment was made.
- **Current demo URL:** none. Run the local demo below.

The current local run used the included synthetic sample. No user CSV cells were sent to the model or saved in history.

## Demo video

The page-only Chrome recording with matched narration is exactly 4:00 (1920×1200, H.264/AAC); its timed script is in [`demo/`](demo/). The demo loads the included sample with **Try a sample dataset**; it identifies the local Ollama and SQLite providers and explains why there is no hosted deployment.

## Run locally

Requirements: Node.js 24 or newer, npm, and Ollama running on `127.0.0.1:11434` with `qwen3.5:9b` available. The demo adapter is pinned to this loopback address and model; it does not accept a configurable or remote model URL.

```sh
npm ci
ollama pull qwen3.5:9b
npm run local-demo
```

Open <http://127.0.0.1:4179>, choose **Try a sample dataset** or upload [`samples/sample-sales.csv`](samples/sample-sales.csv), then ask a question such as “What is the average Revenue?” The server prints that it is using loopback Ollama and local SQLite. The CSV stays in the browser; DuckDB-WASM creates a temporary in-memory table on that device. Local history is kept in `.wrangler/local-demo.sqlite`, which Git ignores.

Run the test suite with:

```sh
npm test
```

The test command builds the Worker bundle and DuckDB assets before running Node’s built-in test runner. The suite covers CSV profiling, Arrow result conversion, SQL injection/mutation rejection, bounded planner retries, privacy redaction, and SQLite-backed persistence across requests and a database reopen.

## How it works

See the [architecture diagram](docs/architecture.md) for the request path.

1. The browser reads, profiles, and previews the selected CSV. It assigns safe internal column IDs (`c0`, `c1`, …) and inferred types.
2. The planner receives the question and column names/types, never the raw CSV rows. In the local demo it calls Ollama at the fixed loopback endpoint. The Cloudflare Worker adapter uses Workers AI when someone configures their own deployment.
3. The server validates the model response against a closed query grammar and compiles a canonical SQL statement with bound parameters. The browser validates it again against the uploaded schema before DuckDB executes it.
4. DuckDB returns deterministic values. The AI explanation receives the question, schema, and validated summary; it cannot see raw CSV cells. The UI shows the result, SQL, table/chart, and column-level evidence.
5. The app writes a bounded session record. It contains query kind, column IDs/types, status, row counts, and (for a scalar aggregate) the aggregate value. It never stores CSV rows, row previews, question text, raw SQL, or SQL filter literals.

The model cannot execute code. Its SQL text is parsed into an allowlisted structure, then rebuilt as canonical SQL; DataPulse never sends the original model SQL to DuckDB. Only one `SELECT` is allowed over `uploaded_data`. Mutations, extra statements, unknown tables/columns, comments, joins, subqueries, and unsupported grammar are rejected.

## Limits

- CSV up to 2 MB, 25,000 data rows, and 40 columns.
- Questions up to 400 characters. SQL supports a small grammar: selected columns, `COUNT`, `SUM`, `AVG`, `MIN`, and `MAX`; up to three `AND` filters; one optional grouping and ordering; and bounded results (20 rows or 15 groups).
- No joins, CTEs, subqueries, `OR`, arbitrary functions, SQL writes, or multiple statements.
- Inference and explanation each retry at most once after a transient or invalid response. Ambiguous requests can return a clarification rather than an assumed calculation.
- Local history is one local SQLite file. Cloudflare uses D1 and the new Vercel adapter uses Neon if an operator later configures those inactive deployments. Each retains at most 20 records per browser session and expires them after 30 days.

## Cloudflare adapter

The repository includes the Cloudflare Workers AI and D1 bindings, but it is not currently deployed. `wrangler.toml` contains a placeholder D1 ID and must be configured for a database the operator controls. The earlier account check found the Worker `usage_model` set to `standard` and the subscription result was inconclusive, so this project does not claim the Cloudflare deployment is free or provide an active hosted URL. Verify current account pricing and usage settings before creating or deploying resources. No deployment, D1 migration, or billing change is part of the current release.

## Vercel and Neon adapter (not deployed)

The `codex/vercel-neon-ai-gateway` branch adds Vercel Node Functions for `/api/plan`, `/api/explain`, `/api/history`, and `/api/health`, with sanitized history and shared request caps in Neon Postgres. CSV rows and DuckDB execution remain in the browser. The local Ollama/SQLite workflow remains available for arbitrary CSVs and questions.

Hosted inference is restricted to the bundled 12-row synthetic sales sample and these three exact questions: “How many rows are in this file?”, “What is the average Revenue?”, and “Which Region has the highest Revenue?” The hosted page hides the upload control, makes the question box read-only, and shows this notice before input. The server rejects other schemas and questions before creating a Neon client or calling AI. It then accepts only the expected sample SQL, and explanations require the exact matching canned query and deterministic sample summary. No CSV cell values are sent to AI. A public browser cannot prove that a visitor clicked the sample button; the server-side allowlist still restricts the only content it can forward to AI to the fixed synthetic schema, questions, and expected results.

This restriction is required by the current [NVIDIA model listing](https://vercel.com/ai-gateway/models/nvidia/nemotron-3.5-lightning-free): it lists `nvidia/nemotron-3.5-lightning-free` as **Free**, while warning that the free endpoint logs prompts and outputs for product improvement, must not receive personal/confidential/sensitive information, and is for trial use rather than production or business-critical systems. The adapter hard-pins that model and `providerOptions.gateway.only: ["nvidia"]`; it defines no model fallback, sends at most 300 output tokens, disables SDK retries, and fails closed when the provider route errors. No request has been sent to this model in this branch. Recheck its price, terms, and availability before any future resource setup.

The global Neon-backed caps are 60 plan/explain/history requests per minute and 1,000 per day, plus 6 model calls per minute and 40 per day. `/api/health` only reports whether required configuration is present and does not make database or AI calls. A typical completed run uses one planner and one explanation call, so the AI cap allows at most 20 complete runs per UTC day. The counters use atomic Postgres upserts and block further requests at the cap. The Neon migration is idempotent and creates only `analysis_history` and `datapulse_request_buckets`; uploaded rows, file names, free-text questions, raw model text, SQL, and filter literals are excluded from history.

### Vercel project settings

If a later resource review approves setup, use these settings for a **new project rooted at this repository**. Do not link or overwrite the unrelated `groupcarbuyingindia` project.

| Setting | Value |
| --- | --- |
| Root directory | `.` (repository root) |
| Framework preset | Other |
| Install command | `npm ci` |
| Build command | `npm run build` |
| Output directory | `dist/vercel` |
| Node.js version | 24.x |
| Function max duration | 60 seconds (`vercel.json`) |
| Required environment variable | `DATABASE_URL` for a new Neon project, stored only in Vercel settings |
| AI authentication | Vercel project OIDC; the AI SDK obtains the token automatically |
| `AI_GATEWAY_API_KEY` | Leave unset; the handler disables hosted inference if it is set |

After creating an approved Neon Free project, configure `DATABASE_URL` locally without committing it and run `npm run migrate:neon` once before deploying. The migration command refuses to run when the variable is absent and does not print its value. The adapter does not apply migrations during requests. Neon currently documents Free at $0/month with 100 CU-hours, 1 GB storage, and 5 GB public transfer per project; compute suspends when its included compute or transfer quota is exhausted. See [Neon plans](https://neon.com/docs/introduction/plans) and [serverless driver](https://neon.com/docs/serverless/serverless-driver). The Vercel project and Neon database do not yet exist, so the hosted settings and migration have not been exercised against a live account.

Vercel documents Node.js 24 and the 60-second Hobby maximum for Functions; see [Node.js versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions) and [Function duration](https://vercel.com/docs/functions/configuring-functions/duration). The exact project settings remain unverified in an actual project. This branch makes no claim of a deployed URL, live Neon persistence, or live AI inference. At review, the AI Gateway dashboard showed no team spend budget or usage, and free credit was not activated. Spend controls were not changed; do not issue a live request until they are reviewed.

## License and reuse

The original DataPulse source is MIT-licensed. DuckDB-WASM is used as an unmodified, version-pinned npm dependency. Its npm and installed package metadata identify version 1.11.0 as MPL-2.0; the tagged package manifest says MIT while its root license says MPL-2.0, so the distributed runtime is handled conservatively under MPL-2.0 with notices included. See [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md), [`licenses/`](licenses/), and the [foundation research and reuse record](docs/research-foundations.md).

No code was copied from DuckDB, SQLGlot, or WrenAI. SQLGlot was audited but is not a dependency; DataPulse uses a small original closed-grammar parser. WrenAI’s repository metadata is `NOASSERTION` and contains components with different licenses, so no WrenAI code, assets, or prompts were reused.

The new server-side dependencies are also unmodified npm packages: `ai@7.1.1` reports Apache-2.0 in npm package metadata, and `@neondatabase/serverless@1.2.2` reports MIT. Their exact versions are pinned in `package.json` and `package-lock.json`; no dependency source was copied into DataPulse.

## Submission files

- [Problem, solution, and evidence](SUBMISSION.md)
- [Architecture](docs/architecture.md)
- [Foundation and license evidence](docs/research-foundations.md)
- [Demo video and script](demo/)
