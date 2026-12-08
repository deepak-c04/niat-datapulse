# DataPulse — CSV answers you can verify
Spreadsheet answers can be hard to audit. DataPulse uses AI to plan a constrained read-only query, validates it against the CSV schema, and computes it locally in DuckDB-WASM—with visible evidence and a replayable receipt.

## Release status

- **Local demo:** verified with the included synthetic sample, real loopback Ollama inference, browser DuckDB-WASM, and file-backed SQLite history. The final browser run used a fresh isolated recording copy and its own SQLite file; the existing demo database was left untouched.
- **Automated checks:** <code>npm test</code> passed 57/57 tests and ran the build for the Worker and Vercel static outputs.
- **Hosted app:** [datapulse-pied.vercel.app](https://datapulse-pied.vercel.app) is live on Vercel Hobby. Standard Protection gates the generated deployment URL; the production alias is publicly reachable.
- **Hosted verification:** the page and sample profile load; browser assets return HTTP 200; Neon sanitized history write/read succeeded. An earlier live synthetic planner request returned HTTP 503. The latest deployment now exposes only fixed provider error categories, stops after one failed provider request, and confirms the Vercel OIDC header is present. No post-deployment model request was made, so hosted inference is still unverified. No provider fallback is enabled.
- **Temporary database:** Neon Claimable is unclaimed and expires at <code>2026-12-11T14:13:51.520Z</code>. Its documented limits are 100 MB storage and 1 GB transfer for up to 72 hours. Claim it before expiry only if you want to retain it; claiming rotates credentials, so update Vercel's <code>DATABASE_URL</code> secret afterward.
- **Local demo:** the recorded demo below is still the verified local Ollama + browser DuckDB-WASM + SQLite path. The previous Cloudflare Worker was removed; its old URL is inactive and the separate D1 database remains untouched.

The current browser path used only the included synthetic CSV. It sent zero CSV cell values to the planner or explanation model.

## Demo video

[Watch the current live walkthrough](demo/datapulse-live-demo.mp4). The silent, page-only Chrome DevTools Protocol capture runs for 207.57 seconds (3:27.57), at 1920×1080, H.264, 30 fps, with no audio. It records a 201.56-second interaction sequence in isolated headless Chrome. The flow loads the bundled synthetic sample, shows the Profit preflight refusal, selects the visible Revenue suggestion, runs real local Ollama inference and browser DuckDB, downloads the receipt, and ends on a temporary report summarizing the actual local replay command. That report route is only in the recording copy, not the app.

The capture log records 379 page frames, zero page errors, and no attempted non-loopback browser hosts. It uses only the included synthetic sample. Both earlier recordings remain unchanged: the original [four-minute clip](demo/datapulse-demo.mp4) and the later [screenshot-sampled version](demo/datapulse-reproducibility-demo.mp4). Neither is the current submission video. The timed sequence is in [demo/demo-script.md](demo/demo-script.md).

## Run locally

Requirements: Node.js 24 or newer, npm, and Ollama running on <code>127.0.0.1:11434</code> with <code>qwen3.5:9b</code> installed. The local adapter is pinned to this loopback address and model; it does not accept a configurable or remote model URL.

    npm ci
    ollama pull qwen3.5:9b
    npm run local-demo

Open <http://127.0.0.1:4179>, choose **Try a sample dataset** or upload <code>demo/sample-sales.csv</code>, then ask “What is the average Revenue?” The CSV remains in the browser; DuckDB-WASM creates a temporary in-memory table on that device. Local history is kept in <code>.wrangler/local-demo.sqlite</code>, which Git ignores.

For a question that names a missing measure, DataPulse checks the schema before inference. For example, “What is the average Profit?” returns <code>unsupported</code>, lists the available columns, and reports <code>modelCalls: 0</code>, <code>sqlExecuted: false</code>, and <code>receiptCreated: false</code>. It does not substitute a similar column name.

Run the tests with:

    npm test

The test command builds the Worker bundle and DuckDB assets plus the isolated Vercel static output before running Node’s built-in test runner. The 57 tests cover CSV profiling, hostile headers, prompt injection, SQL injection and mutation rejection, Arrow typed-array conversion, exact-column preflight, bounded retries, sanitized provider diagnostics/no provider retry, privacy redaction, sanitized history, deterministic receipts, fingerprint mismatch rejection, and real local DuckDB-WASM receipt replay.

## How it works

See the [architecture diagram](docs/architecture.md) for the request path and trust boundaries.

1. The browser reads, profiles, and previews the selected CSV. It assigns safe internal column IDs such as <code>c0</code> and inferred types.
2. The planner receives the question and column names/types, never raw CSV rows. In the local demo it calls Ollama at the fixed loopback endpoint. The Cloudflare Worker adapter uses Workers AI only if an operator configures a separate deployment.
3. The server validates the model response against a closed query grammar and compiles canonical SQL with bound parameters and deterministic ordering for row/group previews. The browser validates it again against the uploaded schema before DuckDB executes it.
4. DuckDB returns deterministic values. The AI explanation receives the question, schema, and computed summary; it cannot see raw CSV cells. The UI shows the result, SQL, table/chart, and column-level evidence.
5. The app writes a bounded session record. It contains query kind, column IDs/types, status, row counts, and (for a scalar aggregate) the aggregate value. It never stores CSV rows, row previews, question text, raw SQL, or SQL filter literals.

The model cannot execute code. Its SQL text is parsed into an allowlisted structure, then rebuilt as canonical SQL; DataPulse never sends the original model SQL to DuckDB. Only one <code>SELECT</code> is allowed over <code>uploaded_data</code>. Mutations, extra statements, unknown tables/columns, comments, joins, subqueries, and unsupported grammar are rejected. No alias mapping is configured: named measures must match a normalized column name exactly.

## Reproducibility receipt

After a completed calculation, **Download reproducibility receipt** exports deterministic JSON. Its SHA-256 dataset fingerprint ties the parsed CSV to a sanitized profile, validated query plan, selected column IDs, engine release, and computed result. Header labels are omitted from the profile. Scalar aggregates are retained; grouped labels are individually hashed; row previews are represented only by a result hash. No source rows, row previews, file name, or natural-language question are written into the receipt or persistent session history. The dataset hash is an integrity fingerprint, not encryption; it can reveal that two known datasets are identical.

For replay, the receipt carries the validated plan, canonical parameterized SQL, and bound filter values. Treat those values as potentially sensitive when sharing an export. The UI displays this before download. Receipt files are only downloaded on request and are not sent to SQLite, D1, Neon, or AI.

Install dependencies, obtain the original CSV, and run:

    npm run verify:receipt -- ./receipt.json ./demo/sample-sales.csv

The verifier checks the dataset fingerprint first, rebuilds the constrained query through the same SQL validator, and replays it in a temporary in-memory DuckDB-WASM database using the pinned npm package. It compares the full deterministic receipt and writes no database or result file. It makes no model or network requests.

On 2026-12-08, the receipt exported by the browser was replayed against <code>demo/sample-sales.csv</code>:

    Verified sha256:728013cd1d4b8119da202328889aedfb4d118e7f87042f7a7884b7fa14463ed3
    Dataset: 12 rows, 5 columns; DuckDB-WASM 1.11.0
    Replay completed locally: 0 model requests, 0 network requests, 0 files written.

The included fixture is byte-identical to the app’s bundled synthetic sample.

## Limits

- CSV up to 2 MB, 25,000 data rows, and 40 columns.
- Questions up to 400 characters. SQL supports a small grammar: selected columns, <code>COUNT</code>, <code>SUM</code>, <code>AVG</code>, <code>MIN</code>, and <code>MAX</code>; up to three <code>AND</code> filters; one optional grouping and ordering; and bounded results (20 rows or 15 groups).
- Row previews receive stable ordering by selected columns; group previews sort by aggregate descending and group key ascending unless a supported order is requested.
- No joins, CTEs, subqueries, <code>OR</code>, arbitrary functions, SQL writes, or multiple statements.
- Invalid model output can receive one bounded correction attempt. The hosted Vercel adapter does not repeat provider failures; it returns a fixed diagnostic code without provider text. Ambiguous requests can return a clarification rather than an assumed calculation.
- Local history is one SQLite file. The Cloudflare adapter uses D1 and the Vercel adapter uses Neon only in deployments an operator separately configures. Each retains at most 20 records per browser session and expires them after 30 days.

## Cloudflare adapter

The repository includes the Cloudflare Workers AI and D1 bindings, but they are inactive. <code>wrangler.toml</code> contains a placeholder D1 ID. The earlier Worker was removed after its <code>standard</code> usage model raised a possible-cost concern and account billing could not be confirmed. Its previous URL is inactive; the separate D1 database was left untouched. The current hosted demo is the Vercel deployment below.

## Vercel and Neon hosted demo

The production site is [https://datapulse-pied.vercel.app](https://datapulse-pied.vercel.app). The public alias returned HTTP 200 anonymously; the generated deployment URL returned HTTP 302 to Vercel Authentication. Vercel reports Vercel Authentication protection, consistent with Standard Protection on Hobby. The project is rooted at the repository directory (<code>.</code>), uses Node.js 24.x, runs <code>npm run build</code>, and serves <code>dist/vercel</code>. Vercel's current project inspection reports Git Repository: Not connected, so pushes do not trigger automatic deployments; the site was deployed with the authenticated Vercel CLI.

The adapter adds Node Functions for <code>/api/plan</code>, <code>/api/explain</code>, <code>/api/history</code>, and <code>/api/health</code>, with sanitized history and shared request caps in Neon Postgres. CSV rows and DuckDB execution remain in the browser. The local Ollama/SQLite workflow remains available for custom CSVs and questions.

Hosted inference is restricted to the bundled 12-row synthetic sales sample and three exact questions: “How many rows are in this file?”, “What is the average Revenue?”, and “Which Region has the highest Revenue?” The hosted page hides the upload control, makes the question box read-only, and shows its data-handling notice before input. The server rejects other schemas and questions before creating a Neon client or calling AI. It then accepts only the expected sample SQL; explanations require the exact matching canned query and deterministic sample summary. No CSV cell values are sent to hosted AI. A public browser cannot prove that a visitor clicked the sample button; the server-side allowlist still restricts the content it can forward to AI to the fixed synthetic schema, questions, and expected results.

This restriction follows the current [NVIDIA model listing](https://vercel.com/ai-gateway/models/nvidia/nemotron-3.5-lightning-free): it lists <code>nvidia/nemotron-3.5-lightning-free</code> as **Free**, while warning that the free endpoint logs prompts and outputs for product improvement, must not receive personal/confidential/sensitive information, and is for trial use rather than production or business-critical systems. The adapter hard-pins that model and <code>providerOptions.gateway.only: ["nvidia"]</code>; it defines no model fallback, disables reasoning for this short structured task, sends at most 300 output tokens, disables SDK retries, and fails closed when the provider route errors. The model documentation states that reasoning tokens count toward the output-token cap, so disabling reasoning preserves the small response budget for the SQL/summary. The only live inference smoke used the fixed sample question “What is the average Revenue?” and its synthetic schema; it returned HTTP 503 with a generic planner-unavailable response. No personal data was sent. The latest source reports only a closed diagnostic code (such as <code>gateway_auth</code> or <code>model_unavailable</code>), never provider messages, and does not make another provider attempt after failure. The latest diagnostic code has not been observed in production because no additional model request has been made. The [Vercel AI Gateway authentication docs](https://vercel.com/docs/ai-gateway/authentication-and-byok) document automatic OIDC tokens for deployed functions. Recheck model price, terms, and availability before future use.

The global Neon-backed caps are 60 plan/explain/history requests per minute and 1,000 per day, plus 6 model calls per minute and 40 per day. <code>/api/health</code> reports required configuration presence, including only a boolean indicating whether the Vercel OIDC header is present; it never returns the token and makes no database or AI calls. A typical completed run uses one planner and one explanation call, so the AI cap allows at most 20 complete runs per UTC day. The counters use atomic Postgres upserts and block further requests at the cap. The Neon migration is idempotent and creates only <code>analysis_history</code> and <code>datapulse_request_buckets</code>; uploaded rows, file names, free-text questions, raw model text, SQL, and filter literals are excluded from history.

### Vercel project settings

These are the settings currently used by the existing DataPulse project. Do not link or overwrite the unrelated <code>groupcarbuyingindia</code> project.

| Setting | Value |
| --- | --- |
| Root directory | <code>.</code> (repository root) |
| Framework preset | Other |
| Install command | <code>npm ci</code> |
| Build command | <code>npm run build</code> |
| Output directory | <code>dist/vercel</code> |
| Node.js version | 24.x |
| Function max duration | 60 seconds (<code>vercel.json</code>) |
| Required environment variable | <code>DATABASE_URL</code>, stored as a hidden Production Secret in Vercel |
| AI authentication | Vercel project OIDC; the AI SDK obtains the token automatically |
| <code>AI_GATEWAY_API_KEY</code> | Leave unset; the handler disables hosted inference if it is set |

The production <code>DATABASE_URL</code> is configured as a Vercel Secret and is never stored in this repository. The local migration credential is in an ignored <code>.env.neon.local</code>; <code>npm run migrate:neon</code> applied four idempotent statements and does not print its value. Migrations are not run during requests. The deployed history route wrote and read back a sanitized synthetic aggregate record from Neon; its response reported <code>rowsSent: 0</code>.

This uses a temporary, unclaimed [Neon Claimable database](https://neon.com/docs/reference/claimable-neon), which expires after 72 hours and is limited to 100 MB storage and 1 GB transfer. The current expiry is <code>2026-12-11T14:13:51.520Z</code>. The app enforces global caps of 60 API calls/minute and 1,000/day, plus 6 model calls/minute and 40/day; exhausting those caps returns an error rather than switching providers. Vercel's [Hobby plan](https://vercel.com/docs/plans/hobby) is free and pauses most included resources at their limits. No paid plan, top-up, billing setting, or account-wide spend policy was changed. If the Claimable database is claimed, Neon rotates credentials: update the Vercel <code>DATABASE_URL</code> Secret and redeploy.

The Vercel deployment is active, but hosted inference is not yet verified: the earlier synthetic planner smoke returned HTTP 503 and the provider-specific cause was not available in function logs. Commit <code>506f6fb</code> was deployed to the public production alias; its health response reports required config and OIDC-header presence as booleans, and the root, health route, and app script return HTTP 200. The deployed UI will show a fixed diagnostic code after a failed hosted request and will not retry the provider; no post-deployment model request has been made. The fully demonstrated AI flow remains the local Ollama demo. For a manual production deployment from this checkout, run <code>npm exec --yes --package=vercel@68.7.0 -- vercel deploy --prod --yes</code> after <code>npm test</code>; the Vercel project was previously reported as not connected to a Git repository, so a push alone may not deploy.

## License and reuse

The original DataPulse source is MIT-licensed. DuckDB-WASM is used as an unmodified, version-pinned npm dependency. Its npm and installed package metadata identify version 1.11.0 as MPL-2.0; the tagged package manifest says MIT while its root license says MPL-2.0, so the distributed runtime is handled conservatively under MPL-2.0 with notices included. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), [licenses/](licenses/), and the [foundation research and reuse record](docs/research-foundations.md).

No code was copied from DuckDB, SQLGlot, or WrenAI. SQLGlot was audited but is not a dependency; DataPulse uses a small original closed-grammar parser. WrenAI’s repository metadata is <code>NOASSERTION</code> and contains components with different licenses, so no WrenAI code, assets, or prompts were reused.

The new server-side dependencies are unmodified npm packages: <code>ai@7.1.1</code> reports Apache-2.0 in npm package metadata, and <code>@neondatabase/serverless@1.2.2</code> reports MIT. Exact versions are pinned in <code>package.json</code> and <code>package-lock.json</code>; no dependency source was copied into DataPulse.

## Submission files

- [Problem, solution, and evidence](SUBMISSION.md)
- [Architecture](docs/architecture.md)
- [Foundation and license evidence](docs/research-foundations.md)
- [Current demo video and timed walkthrough](demo/)
