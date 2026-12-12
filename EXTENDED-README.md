# Fast Find 10K Extended — v0.2.12 build package

Based on the `feat/search-inside-base` branch. Existing plugin ID `fast-find` is retained. This ZIP includes the complete source and plugin packaging files. Build the WASM and TypeScript bundle with the Windows build script before installing; do not overwrite your working installation until testing in a separate vault.

## Windows build

Install Node.js/npm and Rust/rustup. From a PowerShell prompt in this directory run `powershell -ExecutionPolicy Bypass -File .\BUILD-EXTENDED.ps1`. The script builds the original WASM engine with the new tokenizer, runs Rust tests and WASM smoke tests, installs npm dependencies, builds and runs the JS tests. If any command fails it stops. Linux/macOS: install the matching wasm-bindgen-cli 0.2.128, add the wasm32-unknown-unknown target, then `make build && make test`.

Copy `plugin/dist/main.js`, `manifest.json`, `styles.css`, `extract.py` into `<test vault>/.obsidian/plugins/fast-find/` after a successful build. Enable the plugin. A full release build could not be run in this Linux sandbox: Rust/cargo and downloadable npm dependencies were unavailable. The included `plugin/dist/main.js` is a packaging preview; rebuild it with the script above before installing.

## Extraction setup (desktop)

Use a dedicated Python environment. For example, on Windows (Python 3.12+):

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -U pip
.\.venv\Scripts\python.exe -m pip install xberg
# Optional alternative:
.\.venv\Scripts\python.exe -m pip install docling
```

Install the OCR backend and models according to the selected Xberg/Docling version's documentation. PaddleOCR support and dependencies vary by version/platform; verify before enabling OCR. Model downloads may require internet access. The helper does not upload document contents to a cloud API. In Fast Find settings, select Xberg (default) or Docling, set absolute Python executable and `extract.py` paths, enable attachment search, configure one or more comma-separated OCR languages, then reload plugin. Attachment search is disabled by default; Markdown search and Bases do not require Python. Start with OCR off and a small set of PDFs; then enable OCR and test Chinese and English images. Use a separate Python environment and pinned, validated dependency versions for deployment.

The extractor stores SQLite results at `.obsidian/plugins/fast-find/document-cache.sqlite3`, keyed by content hash, extension, backend, OCR settings, and engine version. Cache-only mode avoids extraction. Search cache and extraction cache are separate. Use the document status, failures, pause/resume commands; a reload/rebuild is needed for some settings. Timeout retries once, then the filename remains searchable. Failed entries may need a rebuild to retry. Thread settings are advisory, not hard memory or CPU limits. Cache files contain extracted private text; protect them as you would your vault.

## Chinese search

Chinese word splitting is on by default. The Rust index records Han characters positionally; the JS worker applies ICU `Intl.Segmenter` dictionary segmentation to unquoted Chinese queries. Quoted phrases retain contiguous matching semantics. This is independent of cm-chs-patch, which is not needed by this search index. OCR language recognition and search tokenization are separate. No traditional/simplified conversion or custom dictionary is included. The Rust and WASM behavior needs a successful build and actual Chinese query testing.

## Symbols and attachments

Use the active-file symbol command or select a Markdown result and press Alt+O (configurable), or click its symbol control. Headings, tags, links, embeds, block IDs are sourced from Obsidian metadata. Enter opens the selected line; Ctrl/Meta chooses a new tab. Existing Bases code is retained. Attachment filters include `type:pdf`, `type:image`, `type:office`, `type:other`. PDF page markers support attempted page navigation; Obsidian runtime compatibility must be tested. Other formats open the original file, not a guaranteed slide/cell/chapter position.

## Validation boundaries

Read TEST-REPORT.md before installing. No old Text Extractor cache import is implemented; its files are not touched. No full Switcher Plus parity or performance guarantee is claimed. Xberg is wired to its async Python API; the adapter is covered with a mocked API test, but a real package extraction and OCR accuracy run remain unverified here. No hard memory cap, complete Obsidian UI integration test, PDF jump validation, or large-vault benchmark was possible here.
