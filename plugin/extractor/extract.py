"""Fast Find local extraction CLI. SQLite cache is independent of search-index rebuilds."""
import argparse
import contextlib
import hashlib
from functools import lru_cache
import importlib.metadata
import json
import os
from pathlib import Path
import sqlite3
import sys
import asyncio
import threading
import time

SCHEMA = 2
DIRECT = {'.txt', '.csv', '.tsv'}
MAX_TEXT = 8_000_000


def source_path(root, relative):
    root = Path(root).resolve(strict=True)
    source = (root / relative).resolve(strict=True)
    if not source.is_relative_to(root) or not source.is_file():
        raise ValueError('File must be inside the vault')
    return source


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def version(backend):
    try:
        return importlib.metadata.version(backend)
    except importlib.metadata.PackageNotFoundError:
        return 'not-installed'


def page_text(pages):
    return '\n\n'.join(f'## Page {number}\n{content}' for number, content in pages)


@lru_cache(maxsize=4)
def docling_converter(ocr, language, timeout_seconds=180):
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.pipeline_options import PdfPipelineOptions, RapidOcrOptions
    from docling.document_converter import DocumentConverter, PdfFormatOption, ImageFormatOption
    opts = PdfPipelineOptions(do_ocr=ocr != 'off', document_timeout=timeout_seconds, enable_remote_services=False)
    # RapidOCR supports Chinese + English models; use documented language names.
    if ocr != 'off':
        langs = _ocr_languages(language)
        aliases = {'chi_sim': 'ch', 'chi_tra': 'ch', 'eng': 'en', 'spa': 'en'}
        opts.ocr_options = RapidOcrOptions(lang=list(dict.fromkeys(aliases.get(lang, lang) for lang in langs)), force_full_page_ocr=ocr == 'force')
    if hasattr(opts, 'accelerator_options'):
        opts.accelerator_options.num_threads = int(os.environ.get('OMP_NUM_THREADS', '2'))
    return DocumentConverter(format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=opts), InputFormat.IMAGE: ImageFormatOption(pipeline_options=opts)})


def _ocr_languages(language):
    aliases = {'zh': 'chi_sim', 'zh-cn': 'chi_sim', 'zh-hans': 'chi_sim', 'zh-tw': 'chi_tra', 'zh-hant': 'chi_tra', 'en': 'eng', 'es': 'spa', 'fr': 'fra', 'de': 'deu', 'ja': 'jpn', 'ko': 'kor'}
    values = language if isinstance(language, (list, tuple)) else str(language).replace(';', ',').split(',')
    return [aliases.get(str(v).strip().lower(), str(v).strip()) for v in values if str(v).strip()] or ['eng']


def convert(path, backend, ocr, language, timeout_seconds=180):
    if path.suffix.lower() in DIRECT:
        return path.read_text(encoding='utf-8-sig', errors='replace')
    if backend == 'xberg':
        from xberg import ExtractInput, ExtractionConfig, OcrConfig, extract
        config = ExtractionConfig(
            output_format='markdown',
            ocr=None if ocr == 'off' else OcrConfig(backend='tesseract', language=_ocr_languages(language)),
            force_ocr=ocr == 'force',
            use_cache=False,
        )
        result = asyncio.run(extract(ExtractInput(kind='uri', uri=str(path)), config))
        if not result.results:
            details = '; '.join(str(getattr(e, 'message', e)) for e in (result.errors or []))
            raise RuntimeError(details or 'Xberg returned no extracted document')
        return result.results[0].content
    if backend == 'docling':
        # Avoid loading the full Docling/OCR pipeline for ordinary text-layer PDFs.
        if path.suffix.lower() == '.pdf' and ocr != 'force':
            try:
                import fitz
                with fitz.open(path) as pdf:
                    pages = [(i + 1, page.get_text('text').strip()) for i, page in enumerate(pdf)]
                if any(text for _, text in pages):
                    return page_text((n, text) for n, text in pages if text)
            except ImportError:
                pass
        result = docling_converter(ocr, language, timeout_seconds).convert(path)
        status = getattr(result.status, 'value', str(result.status)).lower()
        if status not in ('success', 'partial_success'):
            raise RuntimeError(f'Docling conversion incomplete: {status}')
        doc = result.document
        if path.suffix.lower() == '.pdf' and doc.pages:
            return page_text((n, doc.export_to_markdown(page_no=n)) for n in sorted(doc.pages))
        return doc.export_to_markdown()
    raise ValueError('Unknown backend')


def extract(root, relative, cache, backend, ocr, language, cache_only=False, converter=convert, max_mb=200, timeout_seconds=180):
    path = source_path(root, relative)
    if path.stat().st_size > max_mb * 1024 * 1024:
        raise ValueError("Document exceeds configured file size")
    sha = digest(path)
    options = json.dumps([SCHEMA, path.suffix.lower(), backend, ocr, language], separators=(',', ':'))
    engine = version(backend)
    cache = Path(cache)
    cache.parent.mkdir(parents=True, exist_ok=True)
    with contextlib.closing(sqlite3.connect(cache, timeout=30)) as db:
        db.execute('CREATE TABLE IF NOT EXISTS extracted (sha TEXT, options TEXT, engine TEXT, text TEXT NOT NULL, PRIMARY KEY (sha, options, engine))')
        if cache_only:
            row = db.execute('SELECT text FROM extracted WHERE sha=? AND options=? ORDER BY rowid DESC LIMIT 1', (sha, options)).fetchone()
        else:
            row = db.execute('SELECT text FROM extracted WHERE sha=? AND options=? AND engine=?', (sha, options, engine)).fetchone()
        if row is not None:
            return {'text': row[0], 'cached': True}
        if cache_only:
            raise RuntimeError('Document has no cached extraction')
        text = converter(path, backend, ocr, language, timeout_seconds) if converter is convert else converter(path, backend, ocr, language)
        if not isinstance(text, str):
            raise TypeError('Extractor did not return text')
        if len(text) > MAX_TEXT:
            raise ValueError('Extracted document exceeds text limit')
        if digest(path) != sha:
            raise RuntimeError('Document changed during extraction')
        with db:
            db.execute('INSERT OR REPLACE INTO extracted VALUES (?,?,?,?)', (sha, options, engine, text))
        return {'text': text, 'cached': False}


def main():
    p = argparse.ArgumentParser()
    for key in ('root', 'cache'):
        p.add_argument('--'+key)
    p.add_argument('--file')
    p.add_argument('--serve', action='store_true')
    p.add_argument('--backend', choices=('xberg', 'docling'), default='xberg')
    p.add_argument('--ocr', choices=('auto','off','force'), default='auto')
    p.add_argument('--language', default='zh')
    p.add_argument('--cache-only', action='store_true')
    p.add_argument('--threads', type=int, choices=range(1,9), default=2)
    p.add_argument('--max-mb', type=int, choices=range(1,2049), default=200)
    a = p.parse_args()
    if hasattr(sys.stdin, 'reconfigure'):
        sys.stdin.reconfigure(encoding='utf-8', errors='strict')
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8', errors='strict')
    if a.serve == bool(a.file):
        p.error('Choose exactly one of --file or --serve')
    for var in ('OMP_NUM_THREADS','OPENBLAS_NUM_THREADS','MKL_NUM_THREADS','RAYON_NUM_THREADS'):
        os.environ[var] = str(a.threads)
    # Preserve the protocol descriptor; route native/Python library stdout to stderr.
    protocol = os.fdopen(os.dup(sys.stdout.fileno()), 'w', encoding='utf-8', buffering=1)
    os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
    config = vars(a).copy()
    def execute(relative):
        try:
            return extract(config['root'], relative, config['cache'], config['backend'], config['ocr'], config['language'], config['cache_only'], max_mb=config['max_mb'], timeout_seconds=config.get('timeout_seconds', 180))
        except Exception as exc:
            return {'error': f'{type(exc).__name__}: {exc}'}
    write_lock = threading.Lock()
    def send(result):
        with write_lock:
            protocol.write(json.dumps(result, ensure_ascii=False) + '\n')
            protocol.flush()
    def execute_with_heartbeat(relative):
        stop = threading.Event()
        def pulse():
            while not stop.wait(5):
                send({'progress': True})
        thread = threading.Thread(target=pulse, daemon=True)
        thread.start()
        try:
            return execute(relative)
        finally:
            stop.set()
            thread.join(timeout=0.2)
    if a.serve:
        first = sys.stdin.readline()
        try:
            initial = json.loads(first)
            supplied = initial['config']
            required = ('root', 'cache', 'backend', 'ocr', 'language', 'cache_only', 'max_mb', 'timeout_seconds')
            if not isinstance(supplied, dict) or any(key not in supplied for key in required):
                raise ValueError('Invalid worker configuration')
            config.update({key: supplied[key] for key in required})
            if config['backend'] not in ('xberg', 'docling') or config['ocr'] not in ('auto', 'off', 'force'):
                raise ValueError('Invalid extraction configuration')
            threads = max(1, min(8, int(supplied.get('threads', 2))))
            for var in ('OMP_NUM_THREADS','OPENBLAS_NUM_THREADS','MKL_NUM_THREADS','RAYON_NUM_THREADS'):
                os.environ[var] = str(threads)
        except Exception as exc:
            send({'error': f'{type(exc).__name__}: {exc}'})
            raise SystemExit(1)
        for line in sys.stdin:
            try:
                job = json.loads(line)
                relative = job['file']
                if not isinstance(relative, str):
                    raise TypeError('file must be a relative path')
                send(execute_with_heartbeat(relative))
            except Exception as exc:
                send({'error': f'{type(exc).__name__}: {exc}'})
    else:
        if not a.root or not a.cache or not a.file:
            p.error('--root, --cache and --file are required outside --serve mode')
        result = execute_with_heartbeat(a.file)
        send(result)
        if 'error' in result:
            raise SystemExit(1)


if __name__ == '__main__':
    main()
