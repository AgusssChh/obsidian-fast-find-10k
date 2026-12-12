# Test report — v0.2.12 source package

Executed in a Linux sandbox with Node 22.16.0, global TypeScript 5.8.3 and Python 3.13.

- Python extractor: **9/9 tests passed**. Covers Unicode paths, cache invalidation/reuse, path confinement, persistent JSONL worker recovery, multilingual OCR code mapping, and a mocked Xberg async API adapter. See `EXTRACTION-TEST-LOG.txt`.
- TypeScript syntax/transpilation: **29 source files, zero diagnostics** using global TypeScript `transpileModule`. This is not semantic type checking.
- JavaScript unit tests: the repository's earlier offline harness recorded 121/121 passing before the latest edits (`OFFLINE-TEST-LOG.txt`). They were not rerun for this package because `npm ci` could not complete in the sandbox; the `esbuild` dependency was unavailable.
- Rust/WASM: not run. `cargo`/`rustc` are unavailable in this sandbox, so Rust unit tests, WASM compilation and the worker smoke test were not run.
- Provider/runtime validation: real Xberg and Docling packages, Obsidian runtime, OCR models and a Windows host were unavailable. The Xberg adapter test uses a mock; real extraction and OCR accuracy remain unverified.

The package implements Xberg as the default backend, UTF-8 JSONL configuration and file-path transport, Python UTF-8 environment flags, a persistent extractor worker with progress heartbeats, Docling's per-document timeout and remote services disabled, a fast PDF text-layer path for Docling, and comma-separated multilingual OCR language settings. Spanish search expansion replaces the German dictionary, but the included Spanish vocabulary is a compact starter list rather than the planned ~400 curated pairs.

The Quick Switcher++ `#`, `@`, `$` mode triggers, active-mode badges/footer hints, and granular symbol-type/outline settings from the handoff are **not implemented yet**. Existing selected-note symbol navigation (`Alt+O`), Chinese tokenization, Bases support and the upstream search features are retained in source.

A complete release build is **not verified**: the sandbox lacked Rust and complete npm dependencies. The bundled `plugin/dist/main.js` is a packaging preview with updated extraction protocol/UI strings, but its embedded WASM was not rebuilt here. Run `BUILD-EXTENDED.ps1` on Windows (or `make build && make test` on Linux/macOS with the pinned toolchain) before installing. Then test in a disposable vault with real PDFs, scans, images, Office documents, multilingual filenames, Bases and Smart Connections. Do not overwrite a production installation until those checks pass.
