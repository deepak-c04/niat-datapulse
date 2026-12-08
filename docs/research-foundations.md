# Foundation research and reuse record

Checked on 2026-12-08. The repository revisions below were verified through GitHub metadata and their license files. No code was copied from these repositories.

| Foundation | Revision checked | License evidence | Use in DataPulse |
| --- | --- | --- | --- |
| [DuckDB](https://github.com/duckdb/duckdb) | [`47c9bd253fc6b344b6f79b7346d45b01b4cde190`](https://github.com/duckdb/duckdb/commit/47c9bd253fc6b344b6f79b7346d45b01b4cde190), 2026-12-07 | GitHub metadata and root [`LICENSE`](https://github.com/duckdb/duckdb/blob/main/LICENSE) report MIT. | No source code copied. The browser engine is separately shipped as the DuckDB-WASM npm package documented below. |
| [SQLGlot](https://github.com/tobymao/sqlglot) | [`4098f37b92146495e6b1aff0dafa059c6d40ac85`](https://github.com/tobymao/sqlglot/commit/4098f37b92146495e6b1aff0dafa059c6d40ac85), 2026-12-07 | GitHub metadata and root [`LICENSE`](https://github.com/tobymao/sqlglot/blob/main/LICENSE) report MIT. | No source code copied or dependency used. DataPulse uses its own small closed-grammar parser and canonical SQL compiler. |
| [WrenAI](https://github.com/Canner/WrenAI) | [`f889292184dcff4f5d106e7d0fad0f5dcc449e0d`](https://github.com/Canner/WrenAI/commit/f889292184dcff4f5d106e7d0fad0f5dcc449e0d), 2026-12-08 | GitHub API metadata is `NOASSERTION`. The repository contains path-specific licenses, including Apache-2.0, CC BY-4.0, and AGPL-licensed components; each package/path needs its own review. See the repository [`LICENSE`](https://github.com/Canner/WrenAI/tree/main) and [license files](https://github.com/Canner/WrenAI/search?q=license&type=code). | No code, assets, or prompts copied; no dependency used. |

## Browser SQL runtime

The exact installed dependency is `@duckdb/duckdb-wasm@1.11.0`. `npm view @duckdb/duckdb-wasm@1.11.0 version license` and the installed package manifest both report `MPL-2.0`. The upstream [`v1.11.0` root LICENSE](https://github.com/duckdb/duckdb-wasm/blob/v1.11.0/LICENSE) is also MPL-2.0. There is a metadata discrepancy: the tagged [`packages/duckdb-wasm/package.json`](https://github.com/duckdb/duckdb-wasm/blob/v1.11.0/packages/duckdb-wasm/package.json) declares MIT, while the npm package metadata and upstream root license say MPL-2.0. DataPulse takes the conservative MPL-2.0 route for all distributed DuckDB-WASM assets.

DataPulse does not edit or vendor DuckDB-WASM source. The version-pinned npm dependency builds the browser bundle, worker, and WebAssembly asset. The corresponding source is available in the [upstream `v1.11.0` tag](https://github.com/duckdb/duckdb-wasm/tree/v1.11.0) and the [exact npm package archive](https://registry.npmjs.org/@duckdb/duckdb-wasm/-/duckdb-wasm-1.11.0.tgz). `package-lock.json` records the exact package version. The public repository includes the MPL-2.0 license text and this source-location notice.

Runtime dependency manifests also include Apache Arrow 6.0.1 (Apache-2.0, with its NOTICE file), `web-worker` 1.5.0 (Apache-2.0), and `wasm-feature-detect` 1.10.1 (Apache-2.0). Their package-provided license/notice files are retained under `licenses/third-party/`. No build-only source files are copied into the application.

## Vercel adapter packages

Checked on 2026-12-08 with npm registry package metadata. `ai@7.1.1` reports Apache-2.0, and `@neondatabase/serverless@1.2.2` reports MIT. Both are pinned in the package manifest and lockfile, used as unmodified dependencies by the optional Node Functions, and neither package's source was copied or vendored. See [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md).
