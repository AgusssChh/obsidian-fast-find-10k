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
def docling_converter(ocr, language):
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.pipeline_options import PdfPipelineOptions, RapidOcrOptions
    from docling.document_converter import DocumentConverter, PdfFormatOption, ImageFormatOption
    opts = PdfPipelineOptions(do_ocr=ocr != 'off')
    # RapidOCR supports Chinese + English models; use documented language names.
    if ocr != 'off':
        lang = {'zh': 'ch', 'ch': 'ch', 'en': 'en', 'zh-Hans': 'ch'}.get(language, language)
        opts.ocr_options = RapidOcrOptions(lang=[lang], force_full_page_ocr=ocr == 'force')
    if hasattr(opts, 'accelerator_options'):
        opts.accelerator_options.num_threads = int(os.environ.get('OMP_NUM_THREADS', '2'))
    return DocumentConverter(format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=opts), InputFormat.IMAGE: ImageFormatOption(pipeline_options=opts)})


def convert(path, backend, ocr, language):
    if path.suffix.lower() in DIRECT:
        return path.read_text(encoding='utf-8-sig', errors='replace')
    if backend == 'kreuzberg':
        from kreuzberg import ExtractionConfig, OcrConfig, PageConfig, extract_file_sync
        config = ExtractionConfig(pages=PageConfig(extract_pages=True),
            ocr=None if ocr == 'off' else OcrConfig(backend='paddleocr', language=language),
            force_ocr=ocr == 'force')
        result = extract_file_sync(str(path), config=config)
        if path.suffix.lower() == '.pdf' and result.pages:
            return page_text((p.page_number, p.content) for p in result.pages)
        return result.content
    if backend == 'docling':
        result = docling_converter(ocr, language).convert(path)
        status = getattr(result.status, 'value', str(result.status))
        if status != 'success':
            raise RuntimeError(f'Docling conversion incomplete: {status}')
        doc = result.document
        if path.suffix.lower() == '.pdf' and doc.pages:
            return page_text((n, doc.export_to_markdown(page_no=n)) for n in sorted(doc.pages))
        return doc.export_to_markdown()
    raise ValueError('Unknown backend')


def extract(root, relative, cache, backend, ocr, language, cache_only=False, converter=convert, max_mb=200):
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
        text = converter(path, backend, ocr, language)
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
        p.add_argument('--'+key, required=True)
    p.add_argument('--file')
    p.add_argument('--serve', action='store_true')
    p.add_argument('--backend', choices=('kreuzberg', 'docling'), default='kreuzberg')
    p.add_argument('--ocr', choices=('auto','off','force'), default='auto')
    p.add_argument('--language', default='zh')
    p.add_argument('--cache-only', action='store_true')
    p.add_argument('--threads', type=int, choices=range(1,9), default=2)
    p.add_argument('--max-mb', type=int, choices=range(1,2049), default=200)
    a = p.parse_args()
    if a.serve == bool(a.file):
        p.error('Choose exactly one of --file or --serve')
    for var in ('OMP_NUM_THREADS','OPENBLAS_NUM_THREADS','MKL_NUM_THREADS','RAYON_NUM_THREADS'):
        os.environ[var] = str(a.threads)
    # Preserve the protocol descriptor; route native/Python library stdout to stderr.
    protocol = os.fdopen(os.dup(sys.stdout.fileno()), 'w', encoding='utf-8', buffering=1)
    os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
    def execute(relative):
        try:
            return extract(a.root, relative, a.cache, a.backend, a.ocr, a.language, a.cache_only, max_mb=a.max_mb)
        except Exception as exc:
            return {'error': f'{type(exc).__name__}: {exc}'}
    def send(result):
        protocol.write(json.dumps(result, ensure_ascii=False) + '\n')
        protocol.flush()
    if a.serve:
        for line in sys.stdin:
            try:
                job = json.loads(line)
                relative = job['file']
                if not isinstance(relative, str):
                    raise TypeError('file must be a relative path')
                send(execute(relative))
            except Exception as exc:
                send({'error': f'{type(exc).__name__}: {exc}'})
    else:
        result = execute(a.file)
        send(result)
        if 'error' in result:
            raise SystemExit(1)


if __name__ == '__main__':
    main()
