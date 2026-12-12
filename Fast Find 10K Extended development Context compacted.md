
# Project Handoff Context: Fast Find 10K Extended
This document summarizes the architecture, development history, resolved/unresolved bugs, user environment, and remaining tasks for extending `obsidian-fast-find-10k`.
## 1. Project Goals & Scope
The objective is to extend Skobylite's **Obsidian Bases**-enabled fork of Fast Find 10K without degrading its Rust/WASM Web Worker search speed or main-thread UI responsiveness:
- **Preserve Core Features:** Keep Rust/WASM fuzzy search, title/alias/heading ranking, live previews, Smart Connections integration, and Skobylite's `feat/search-inside-base` Obsidian Bases search.
- **Multi-Format Attachment Extraction & OCR:** Replace Obsidian's Text Extractor (Tesseract.js / `pdf-extract`) with local out-of-process extraction supporting PDF (native text + scanned OCR), images (`WEBP`, `JPG`, `PNG`, `TIFF`), `DOCX`, `PPTX`, `XLSX`, `EPUB`, `HTML`, `TXT`, and `CSV`.
- **Extraction Backends:** Use **Xberg** (`xberg-io/xberg`, the v1 successor to the deleted `kreuzberg` repo) as the fast default backend and **Docling** (`docling-project/docling`) as the advanced layout/OCR backend.
- **Independent SQLite Cache:** Store extracted text in a standalone SHA-256 content-hash SQLite cache (`document-cache.sqlite3`) inside the plugin directory, completely decoupled from Text Extractor's legacy cache.
- **Multilingual OCR Support:** Allow configuring multiple OCR languages simultaneously (similar to Omnisearch), independent of search tokenization languages.
- **Chinese Word Segmentation & Substring Search:** Resolve `ssp-data/obsidian-fast-find-10k#11` without external plugins (`cm-chs-patch`) using Chromium ICU `Intl.Segmenter` + Rust positional Han-character tokenization.
- **Spanish Search Expansion (Replacing German):** Remove compiled German dictionary expansion (`dict/de.txt`) and replace it with English ↔ Spanish expansion (`dict/es.txt`), accent normalization, and Spanish UI/settings.
- **Quick Switcher++ Style Modes & Visual Hints:** Add configurable mode triggers (`#` global headings, `@` selected note symbols, `$` active editor symbols), granular symbol settings, prominent active-mode visual badges/pills, and compact bottom hotkey hints (`Ctrl+?`, `Ctrl+L`, `#`, `@`, `Esc`).
- **Simplified Setup & QA:** Streamline Python setup steps, update `manifest.json`, and provide a tester verification checklist.
---
## 2. Repository & User Environment
|**Item**|**Detail**|
|---|---|
|**Upstream Base**|`skobylite/obsidian-fast-find-10k` (branch `feat/search-inside-base`)|
|**Active Development Repo**|`[https://github.com/AgusssChh/obsidian-fast-find-10k](https://github.com/AgusssChh/obsidian-fast-find-10k)` (latest referenced commit: `091cdbd3ad4933dffc8949102ca4ddfa0b8c32ae`)|
|**Operating System**|Windows|
|**Target Plugin Folder**|`C:\00 My Root Folder\Otros\Obsidian Stuff\Copy of My Vault\.obsidian\plugins\fast-find-fork\`|
|**Built Plugin Artifacts**|`main.js`, `manifest.json`, `styles.css`, `extract.py`|
|**Python Executable**|`C:\Python314\python.exe` (Python 3.14)|
|**Installed Python Packages**|`docling` (`2.158.0`, verified `Import OK`) and `xberg` in `C:\Users\aczj2\AppData\Roaming\Python\Python314\site-packages` (keep outside vault; remove duplicate vault `.venv` if unused)|
|**Extractor Script Path**|`C:\00 My Root Folder\Otros\Obsidian Stuff\Copy of My Vault\.obsidian\plugins\fast-find-fork\extract.py`|
|**Legacy Text Extractor Cache**|Moved to backup by user; not needed by this plugin|
---
## 3. Current Architecture
- **Rust/WASM Search Engine (****`crates/ff10k-core`****,** **`crates/ff10k-wasm`****):** Compiled to `wasm32-unknown-unknown` and executed in a dedicated Web Worker. Handles inverted indexing, ranking, fuzzy matching, Chinese positional Han-character tokenization (`tokenize.rs`), and language dictionary expansion (`rank.rs`).
- **Obsidian Plugin Layer (****`plugin/src/`****):** TypeScript UI (`modal.ts`, `settings.ts`, `settings-tab.ts`, `help.ts`, `main.ts`), incremental vault indexer (`indexer.ts`), symbol navigator, and child-process extraction manager (`DocumentExtractor`).
- **Out-of-Process Extractor (****`extract.py`****):** Spawned Python process executing `xberg` or `docling` outside the Obsidian main thread and WASM worker, persisting extracted text to `document-cache.sqlite3`.
---
## 4. Chronological Development & Troubleshooting Log
- **Phase 1 — Benchmark & Architecture Selection:** User experienced `Text Extractor - OCR Worker timeout` in CFR Find after Omnisearch finished caching, while finding Omnisearch sluggish on queries. Evaluated Omnisearch (main-thread MiniSearch), CFR Find (Web Worker MiniSearch), and Fast Find 10K (Rust/WASM Web Worker). Selected `skobylite/obsidian-fast-find-10k` (`feat/search-inside-base`) to combine WASM speed + Bases with external Python OCR/document extraction and Switcher++ symbol navigation.
- **Phase 2 — Initial Extended Implementation:** Implemented extraction provider interface (Kreuzberg/Docling), SQLite content-hash cache, bounded indexing queue, attachment type filters, basic symbol picker (`Alt+O`), and Chinese tokenization (`Intl.Segmenter` + Rust Han-character positions). Created `BUILD-EXTENDED.ps1`.
- **Phase 3 — Build & Test Fixes:**
    - _Rust Debug Perf Tests:_ `cargo test --workspace` failed on `long_bracket_lines_are_linear` (117 ms > 100 ms) and `performance_smoke_2000_docs` (135.73 ms > 100 ms) under unoptimized debug builds. Resolved via `$env:FF10K_PERF_SLACK = "3"` and `-- --test-threads=1` (178/178 Rust unit tests pass).
    - _TypeScript Strict Type Error:_ `plugin/src/indexer.ts:276` failed with `TS2322: Type 'boolean | undefined' is not assignable to type 'boolean'`. Fixed by changing `this.documents?.enabled` to `this.documents?.enabled === true`.
    - _Golden Test Fixtures:_ Extracting over an old directory caused duplicate fixture results; moving to a clean directory without `fixtures/vault` caused `golden_core` to fail with `os error 3` (`fixtures/vault` path not found). Confirmed harmless to `main.js` generation.
    - _Plugin Runtime Verification:_ User built all 4 plugin files (`main.js`, `manifest.json`, `styles.css`, `extract.py`), installed them in the test vault, and confirmed Markdown search works inside Obsidian.
- **Phase 4 — Active Runtime & Test Bugs Reported in Latest Turn:**
    - _Kreuzberg Replaced by Xberg:_ `kreuzberg` repository was deleted and replaced by `xberg-io/xberg` (`pip install xberg`). User installed `xberg`, but `extract.py` and settings still expect `kreuzberg`.
    - _Windows UTF-8 Filename Mojibake:_ Extracting attachments with Spanish accents or Chinese characters failed with `FileNotFoundError: [WinError 2]` due to CP1252/Latin-1 decoding corruption (`Vasos Región Dorsal-001.webp` → `Vasos RegiÃ³n Dorsal-001.webp`; `音乐-001.webp` → `éŸ³ä¹\udc90-001.webp`) in `DocumentExtractor` stdio/IPC.
    - _Docling Extraction Timeout:_ Even with `Docling 2.158.0` (`Import OK`) and `ocr_lang = en`, `test document.pdf` failed with `Error: Document extraction timed out` at `DocumentExtractor` (`plugin:fast-find-fork:4025`).
    - _Windows_ _`npm test`_ _Path Failure:_ 11 TypeScript tests fail because `new URL('..', import.meta.url).pathname` produces `/C:/00%20My%20Root%20Folder/...` on Windows instead of a native filesystem path.
---
## 5. Pending Tasks & Implementation Plan
1. **Fix Windows UTF-8 Encoding in** **`DocumentExtractor`** **&** **`extract.py`****:**
    - Pass `PYTHONUTF8: "1"` and `PYTHONIOENCODING: "utf-8"` in `child_process.spawn` environment variables.
    - Send file paths and config over UTF-8 JSON (`stdin` / temp JSON manifest) rather than raw Windows CLI arguments, and call `sys.stdin.reconfigure(encoding="utf-8")` / `sys.stdout.reconfigure(encoding="utf-8")` in `extract.py`.
2. **Switch Primary Backend to** **`xberg`** **& Fix Docling Timeouts:**
    - Replace `kreuzberg` references in `extract.py`, `settings.ts`, `settings-tab.ts`, and `indexer.ts` with `xberg` (`from xberg import extract, ExtractionConfig, OcrConfig` / batch API).
    - Keep a warm persistent Python worker process instead of cold-importing Docling/Xberg per file.
    - Add a fast native PDF text-layer check before invoking full OCR, configure Docling `document_timeout` / disable unexpected remote network fetches during indexing, and emit progress heartbeats so large/slow files do not prematurely trip the Node watchdog timer.
    - Support multiple OCR languages simultaneously (array/comma-separated list passed to `OcrConfig(language=[...])` or Docling OCR options), decoupled from search index languages.
3. **Replace German (****`de`****) with Spanish (****`es`****):**
    - Replace `crates/ff10k-core/dict/de.txt` with `dict/es.txt`, update `rank.rs` and Rust tests, add accent-insensitive matching, and update `settings.ts`, `settings-tab.ts`, `modal.ts`, `help.ts`, and TS tests.
4. **Implement Full Quick Switcher++ Style Modes & UI Indicators:**
    - Add configurable triggers (`#` headings mode, `@` selected note symbols, `$` active editor symbols) and settings toggles for symbol types (headings, tags, links, embeds, block IDs, Canvas nodes, links to headings/blocks) and outline display mode.
    - Render an immediate active-mode badge/pill in the search modal header and compact bottom keyboard hotkey hints (`Ctrl+?`, `Ctrl+L`, `#`, `@`, `Esc`).
5. **Fix Build Script & Windows Test Harness:**
    - Replace `new URL('..', import.meta.url).pathname` with `fileURLToPath(new URL('..', import.meta.url))` across the 11 failing TypeScript test files.
    - Update `BUILD-EXTENDED.ps1` to skip `golden_core` with a warning when `fixtures/vault` is absent.
6. **Manifest, Setup Simplification & QA Checklist:**
    - Update `manifest.json` metadata/version, simplify user setup instructions around existing `C:\Python314\python.exe`, and deliver a manual verification checklist for Obsidian testing.

