/** Page markers are written by the extractor. The engine's line numbers are zero-based. */
export function pageAtLine(text: string, line: number | null): number | null {
	if (line === null || line < 0) return null;
	let page: number | null = null;
	const lines = text.split('\n');
	for (let i = 0; i <= Math.min(line, lines.length - 1); i++) {
		const match = /^## Page ([1-9][0-9]*)\s*$/.exec(lines[i]);
		if (match) page = Number(match[1]);
	}
	return page;
}
