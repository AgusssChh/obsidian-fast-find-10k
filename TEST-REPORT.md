# Test report — source preview

Executed in a Linux sandbox with Node 22.16.0, global TypeScript 5.8.3 and Python 3.13.

- TypeScript transpilation: zero reported syntax/transpile diagnostics; **not semantic type checking**.
- 121/121 JS tests passed in a temporary offline harness, compiling source to CommonJS using global TypeScript and substituting an esbuild import adapter and minimal Obsidian stubs. Includes Bases scope, cache, indexer, preview, settings, UI helpers, smart connections, and new Chinese query/page/format tests. The original worker-smoke and engine-client suites were not run. See OFFLINE-TEST-LOG.txt. This does not establish actual plugin build compatibility.
- 7/7 Python tests passed: Unicode extraction, content invalidation, rename reuse, cache-only, failure handling, path confinement, page markers and JSONL worker continuation (some covered in the same test). See EXTRACTION-TEST-LOG.txt.
- Rust tokenizer/query tests added, not executed. No Rust compiler, wasm-bindgen, actual npm dependencies, Obsidian runtime, Kreuzberg or Docling installed; dependency network access unavailable. Therefore actual WASM integration, provider extraction, OCR accuracy, PDF jumps, symbols UI, build/typecheck, real-vault regression and performance remain unverified.

Run BUILD-EXTENDED.ps1 on a configured Windows machine for full build and available repository tests. Then use a disposable vault to test all formats, scanned/normal PDFs, mixed Chinese and English, existing Bases navigation, and concurrent extraction while typing. Do not deploy to a production vault until validated.
