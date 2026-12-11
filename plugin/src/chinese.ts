// ICU dictionary-based segmentation in Chromium, independent of CodeMirror plugins.
// The Rust index uses positional Han characters, so both ICU words and exact quoted phrases
// work without rewriting stored note text or introducing a second WASM dictionary.
let segmenter: Intl.Segmenter | undefined;
const HAN_RUN = /\p{Script=Han}{2,}/gu;
export function segmentChineseQuery(query: string, enabled = true): string {
	if (!enabled || !/\p{Script=Han}/u.test(query) || typeof Intl.Segmenter !== 'function') return query;
	segmenter ??= new Intl.Segmenter('zh', { granularity: 'word' });
	return query.replace(/"[^"]*"?|[^\s"]+/gu, token => {
		if (/^(?:["#\-\[]|path:|type:)/iu.test(token)) return token;
		return token.replace(HAN_RUN, run => [...segmenter!.segment(run)].map(s => s.segment).join(' '));
	});
}
