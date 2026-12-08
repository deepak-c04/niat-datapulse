# DataPulse architecture

```mermaid
flowchart LR
  subgraph Browser[User browser]
    CSV[CSV File API]
    Profile[Parse, profile, preview]
    SQLCheck[Validate schema and query again]
    DuckDB[DuckDB-WASM temporary table]
    View[Table or chart, exact SQL, evidence, trace]
    CSV --> Profile --> SQLCheck --> DuckDB --> View
  end

  subgraph Server[DataPulse API handlers]
    Plan[/api/plan]
    Guard[Allowlisted parser and canonical SQL compiler]
    Explain[/api/explain]
    History[/api/history]
    HostedPolicy[Sample-only gate and global quota]
    Plan --> Guard
  end

  subgraph Providers[Provider adapters]
    WorkersAI[Cloudflare Workers AI]
    Ollama[Ollama qwen3.5:9b at 127.0.0.1]
    D1[(Cloudflare D1)]
    SQLite[(Local SQLite file)]
    VercelAI[Vercel AI Gateway via OIDC · NVIDIA only]
    Neon[(Neon Postgres history and global caps)]
  end

  Profile -- question and schema only --> Plan
  WorkersAI --> Plan
  Ollama --> Plan
  Guard -- canonical SELECT and bound parameters --> SQLCheck
  View -- question, schema and deterministic summary --> Explain
  WorkersAI --> Explain
  Ollama --> Explain
  VercelAI --> Plan
  VercelAI --> Explain
  Plan --> HostedPolicy
  Explain --> HostedPolicy
  HostedPolicy --> VercelAI
  View -- sanitized session record --> History
  History --> D1
  History --> SQLite
  History --> Neon
  HostedPolicy --> Neon
```

## Request and trust boundaries

1. **File read:** the browser reads the CSV locally, enforces file/row/column bounds, infers types, and assigns internal column IDs. Raw rows are retained only in browser memory for the current analysis.
2. **Planning:** the browser sends the question and schema to `/api/plan`. It sends no CSV cell values. The model output is untrusted text. The Vercel adapter permits only the bundled sample schema and three fixed demo questions before opening a Neon client or calling AI.
3. **Validation and compilation:** the server parses the model output into a closed allowlisted structure and checks every identifier against the uploaded schema. It produces a canonical query and bound parameters. Only that canonical query is returned. The browser validates the query again before execution.
4. **Deterministic execution:** DuckDB-WASM creates a temporary table in the browser and executes one prepared read-only `SELECT`. The uploaded file is not changed. Result values and column evidence are rendered in the browser.
5. **Explanation:** the browser sends the question, schema, and deterministic result summary to `/api/explain`. The model receives no raw CSV cells. Its natural-language output is checked for unsupported numeric claims and vague wording; rejected output is retried once, then a deterministic fallback is shown.
6. **History:** `/api/history` stores only bounded metadata. The inactive Cloudflare configuration binds D1, the Vercel adapter uses Neon Postgres, and the local demo uses Node’s built-in SQLite at `.wrangler/local-demo.sqlite`. All exclude raw rows, preview values, questions, original SQL, and filter literals.

## AI behavior and recovery

The planner must return a structured query, a clarification, or an unsupported result. Ambiguous metric, grouping, filter, or date-range requests should ask for clarification. A malformed or unsafe query is rejected and receives one bounded correction attempt. A hosted provider failure is not retried; it returns a closed diagnostic category such as <code>gateway_auth</code> or <code>model_unavailable</code>. Provider messages, headers, tokens, and response bodies are not returned. The UI trace records the actual stages, retry/error categories, and safe observations; it redacts questions, raw model output, SQL literals, and row values.

The local demo runs the same built Worker handlers inside a Node HTTP server bound to `127.0.0.1:4179`. Its adapter has a fixed Ollama destination and model and rejects cross-origin requests. The Vercel Node Functions use the AI SDK with a hard NVIDIA provider allowlist, no fallback, no stored gateway key, and Neon-backed quota/history. The model page marks the selected endpoint Free but also discloses provider prompt/response logging and trial-only use; hosted mode is therefore limited to synthetic fixtures. The Vercel deployment is active; its latest sample-only planner call returned HTTP 503 with <code>provider_unavailable</code> in one attempt. No provider text or fallback is exposed. The Cloudflare Worker is inactive.

## Persistence

Cloudflare D1 migrations create the history table and remove legacy question text. The idempotent Neon migration creates the same history table plus atomic request-budget buckets. The local suite verifies Neon adapter reads/writes across recreated handlers with an injected driver; it does not claim a live Neon database test. SQLite tests write/read records across requests and reopen the database. The app keeps up to 20 records per session for 30 days; session IDs are random browser-local identifiers. Clearing a session deletes its saved records.
