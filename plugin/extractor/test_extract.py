import unittest, tempfile, pathlib, subprocess, sys, json, types
from extract import extract, page_text, _ocr_languages, convert

class ExtractionTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.root = pathlib.Path(self.tmp.name) / 'vault'; self.root.mkdir()
        self.cache = pathlib.Path(self.tmp.name) / 'cache.sqlite3'
        self.file = self.root / '中文.txt'; self.file.write_text('中文搜索 English', encoding='utf-8')
    def run_extract(self, name='中文.txt', **kw):
        return extract(self.root, name, self.cache, 'xberg', 'auto', 'zh', **kw)
    def test_unicode_and_cache(self):
        self.assertEqual(self.run_extract(), {'text':'中文搜索 English','cached':False})
        self.assertTrue(self.run_extract()['cached'])
        self.assertTrue(self.run_extract(cache_only=True)['cached'])
    def test_content_changed(self):
        self.run_extract(); self.file.write_text('new', encoding='utf-8')
        with self.assertRaises(RuntimeError): self.run_extract(cache_only=True)
        self.assertEqual(self.run_extract()['text'], 'new')
    def test_rename_reuse(self):
        self.run_extract(); self.file.rename(self.root / 'renamed.txt')
        self.assertTrue(self.run_extract('renamed.txt', cache_only=True)['cached'])
    def test_failure_not_cached(self):
        def fail(*args): raise RuntimeError('broken')
        with self.assertRaises(RuntimeError): self.run_extract(converter=fail)
        self.assertFalse(self.run_extract()['cached'])
    def test_path_escape(self):
        (self.root.parent / 'outside.txt').write_text('outside')
        with self.assertRaises(ValueError): self.run_extract('../outside.txt')
    def test_xberg_async_api_adapter(self):
        calls = {}
        class FakeInput:
            def __init__(self, **kwargs): calls['input'] = kwargs
        class FakeConfig:
            def __init__(self, **kwargs): calls['config'] = kwargs
        class FakeOcr:
            def __init__(self, **kwargs): calls['ocr'] = kwargs
        class FakeDoc:
            content = 'extracted text'
        class FakeResult:
            results = [FakeDoc()]
        async def fake_extract(source, config):
            calls['called'] = True
            return FakeResult()
        module = types.ModuleType('xberg')
        module.ExtractInput, module.ExtractionConfig, module.OcrConfig, module.extract = FakeInput, FakeConfig, FakeOcr, fake_extract
        from unittest.mock import patch
        with patch.dict(sys.modules, {'xberg': module}):
            self.assertEqual(convert(self.root / 'sample.pdf', 'xberg', 'auto', 'zh,en'), 'extracted text')
        self.assertEqual(calls['input'], {'kind': 'uri', 'uri': str(self.root / 'sample.pdf')})
        self.assertEqual(calls['ocr'], {'backend': 'tesseract', 'language': ['chi_sim', 'eng']})
        self.assertTrue(calls['called'])

    def test_multiple_ocr_languages(self):
        self.assertEqual(_ocr_languages('zh,en,spa'), ['chi_sim', 'eng', 'spa'])
        self.assertEqual(_ocr_languages('zh;en'), ['chi_sim', 'eng'])

    def test_page_markers(self):
        self.assertEqual(page_text([(1,'a'),(2,'b')]), '## Page 1\na\n\n## Page 2\nb')
    def test_server_survives_failure(self):
        args = [sys.executable, str(pathlib.Path(__file__).with_name('extract.py')), '--serve']
        config = {'config': {'root': str(self.root), 'cache': str(self.cache), 'backend': 'xberg', 'ocr': 'auto', 'language': 'zh', 'cache_only': False, 'max_mb': 200, 'timeout_seconds': 180}}
        payload = json.dumps(config, ensure_ascii=False) + '\n' + json.dumps({'file':'missing.pdf'}, ensure_ascii=False) + '\n' + json.dumps({'file':self.file.name}, ensure_ascii=False) + '\n'
        result = subprocess.run(args, input=payload, text=True, encoding='utf-8', capture_output=True, check=True, timeout=15)
        a,b = map(json.loads,result.stdout.splitlines()); self.assertIn('error',a); self.assertEqual(b['text'],'中文搜索 English')

if __name__ == '__main__': unittest.main()
