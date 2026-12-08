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

  subgraph Server[DataPulse request handler]
    Plan[/api/plan]
    Guard[Allowlisted parser and canonical SQL compiler]
    Explain[/api/explain]
    History[/api/history]
    Plan --> Guard
  end

  subgraph Providers[Provider adapters]
    WorkersAI[Cloudflare Workers AI]
    Ollama[Ollama qwen3.5:9b at 127.0.0.1]
    D1[(Cloudflare D1)]
    SQLite[(Local SQLite file)]
  end

  Profile -- question and schema only --> Plan
  WorkersAI --> Plan
  Ollama --> Plan
  Guard -- canonical SELECT and bound parameters --> SQLCheck
  View -- question, schema and deterministic summary --> Explain
  WorkersAI --> Explain
  Ollama --> Explain
  View -- sanitized session record --> History
  History --> D1
  History --> SQLite
```

## Request and trust boundaries

1. **File read:** the browser reads the CSV locally, enforces file/row/column bounds, infers types, and assigns internal column IDs. Raw rows are retained only in browser memory for the current analysis.
2. **Planning:** the browser sends the question and schema to `/api/plan`. It sends no CSV cell values. The model output is untrusted text.
3. **Validation and compilation:** the server parses the model output into a closed allowlisted structure and checks every identifier against the uploaded schema. It produces a canonical query and bound parameters. Only that canonical query is returned. The browser validates the query again before execution.
4. **Deterministic execution:** DuckDB-WASM creates a temporary table in the browser and executes one prepared read-only `SELECT`. The uploaded file is not changed. Result values and column evidence are rendered in the browser.
5. **Explanation:** the browser sends the question, schema, and deterministic result summary to `/api/explain`. The model receives no raw CSV cells. Its natural-language output is checked for unsupported numeric claims and vague wording; rejected output is retried once, then a deterministic fallback is shown.
6. **History:** `/api/history` stores only bounded metadata. Production configuration binds D1. The local demo uses Node’s built-in SQLite at `.wrangler/local-demo.sqlite`. The record excludes raw rows, preview values, questions, original SQL, and filter literals.

## AI behavior and recovery

The planner must return a structured query, a clarification, or an unsupported result. Ambiguous metric, grouping, filter, or date-range requests should ask for clarification. A malformed or unsafe query is rejected and receives one bounded correction attempt. The UI trace records the actual stages, retry/error categories, and safe observations; it redacts questions, raw model output, SQL literals, and row values.

The local demo runs the same built Worker handlers inside a Node HTTP server bound to `127.0.0.1:4179`. Its adapter has a fixed Ollama destination and model and rejects cross-origin requests. The production adapter is Workers AI with D1 history. No active Cloudflare Worker exists in this release.

## Persistence

Cloudflare D1 migrations create the history table and remove legacy question text. Tests write/read records across requests and reopen the SQLite database. The app keeps up to 20 records per session for 30 days; session IDs are random browser-local identifiers. Clearing a session deletes its saved records.
