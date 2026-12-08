# Third-party notices

DataPulse is original project code under the root MIT License. Its browser and optional Vercel Node runtimes use these unmodified third-party npm packages:

| Component | Version | License and source |
| --- | --- | --- |
| `@duckdb/duckdb-wasm` | 1.11.0 | MPL-2.0 per the exact npm registry metadata and installed package manifest. See [`licenses/MPL-2.0.txt`](licenses/MPL-2.0.txt), the [upstream v1.11.0 source tag](https://github.com/duckdb/duckdb-wasm/tree/v1.11.0), and the [exact npm package archive](https://registry.npmjs.org/@duckdb/duckdb-wasm/-/duckdb-wasm-1.11.0.tgz). |
| `ai` | 7.1.1 | Apache-2.0 per npm package metadata; used only by the optional Vercel Node Functions. No upstream source copied. |
| `@neondatabase/serverless` | 1.2.2 | MIT per npm package metadata; used only by the optional Vercel Node Functions and migration script. No upstream source copied. |

The upstream v1.11.0 root LICENSE is MPL-2.0, while its tagged package.json declares MIT. The registry package metadata and the installed package.json both declare MPL-2.0. DataPulse preserves this discrepancy and applies MPL-2.0 to the distributed DuckDB-WASM bundle, worker, and WebAssembly file. The upstream package source is unmodified and is not vendored in this repository. The pinned dependency and lockfile identify the reproducible source package. The same notices are published by the deployed app at `/THIRD_PARTY_NOTICES.md`.

The npm dependency tree contains Apache Arrow 6.0.1 (Apache-2.0; includes the Apache Arrow NOTICE and SFrame BSD-3-Clause notice), `web-worker` 1.5.0 (Apache-2.0), `wasm-feature-detect` 1.10.1 (Apache-2.0), FlatBuffers 1.12.0 (Apache-2.0), and `json-bignum` 0.0.3 (MIT as stated by its included LICENSE file despite missing SPDX metadata). License/notice files gathered from the locked dependency tree are retained in [`licenses/third-party/`](licenses/third-party/). Build-only dependencies are not included in the browser runtime bundle.

The Vercel packages are pinned in `package.json` and `package-lock.json`. Their source remains under the package-provided license in the npm dependency tree; DataPulse does not vendor or modify that source. The DataPulse application source and the DuckDB-WASM runtime remain separate components. The root MIT license does not remove the rights or conditions attached to third-party files.
