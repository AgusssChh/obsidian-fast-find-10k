// Symbol modes (`#` vault headings, `@` selected note symbols, `$` active editor symbols):
// pure helpers shared by the modal, the symbol picker and the tests (no Obsidian runtime).

import type { CachedMetadata } from 'obsidian';
import type { Hit } from '../protocol';
import { DEFAULT_SYMBOL_TRIGGERS, DEFAULT_SYMBOL_TYPES, type SymbolOutlineSetting, type SymbolTriggers, type SymbolTypes } from '../settings';
import { fold } from './fold';

export type SymbolMode = 'headings' | 'selectedNote' | 'activeEditor';

export interface SymbolEntry {
	/** `H1`..`H6`, `Tag`, `Link`, `Embed`, `Block`, `Subpath` (a link to a heading/block) or `Canvas`. */
	kind: string;
	label: string;
	/** Zero-based line the symbol sits on. */
	line: number;
	/** Heading level 1–6 (headings only), used for the outline's indentation. */
	level?: number;
}

export interface SymbolFile {
	path: string;
	title: string;
}

export interface SymbolSection {
	file: SymbolFile;
	entries: SymbolEntry[];
}

export interface TriggerMatch {
	mode: SymbolMode;
	trigger: string;
	/** The query after the trigger character (may be ''). */
	term: string;
}

/** The symbols of one note's metadata cache, filtered by `types`, in line order. */
export function symbolEntries(cache: CachedMetadata | null, types: SymbolTypes = DEFAULT_SYMBOL_TYPES): SymbolEntry[] {
	if (!cache) return [];
	const entries: SymbolEntry[] = [];
	if (types.headings) {
		for (const h of cache.headings ?? []) entries.push({ kind: `H${h.level}`, label: h.heading, line: h.position.start.line, level: h.level });
	}
	if (types.tags) {
		for (const t of cache.tags ?? []) entries.push({ kind: 'Tag', label: t.tag, line: t.position.start.line });
	}
	if (types.links) {
		for (const l of cache.links ?? []) {
			// a subpath link is listed as Subpath below when that kind is on, so it is not doubled here
			if (types.linkSubpaths && l.link.includes('#')) continue;
			entries.push({ kind: 'Link', label: l.original, line: l.position.start.line });
		}
	}
	if (types.embeds) {
		for (const e of cache.embeds ?? []) entries.push({ kind: 'Embed', label: e.original, line: e.position.start.line });
	}
	if (types.blocks) {
		for (const [id, b] of Object.entries(cache.blocks ?? {})) entries.push({ kind: 'Block', label: `^${id}`, line: b.position.start.line });
	}
	if (types.linkSubpaths) {
		// links whose target carries a subpath (`[[Note#Heading]]`, `[[Note#^block]]`); embeds are listed above
		for (const l of cache.links ?? []) {
			if (l.link.includes('#')) entries.push({ kind: 'Subpath', label: l.original, line: l.position.start.line });
		}
	}
	return entries.sort((a, b) => a.line - b.line || kindOrder(a.kind) - kindOrder(b.kind));
}

function kindOrder(kind: string): number {
	return kind.startsWith('H') ? Number(kind.slice(1)) : 10;
}

/** The text nodes of a parsed `.canvas` file: each node's first non-empty line is its label. */
export function canvasNodeEntries(json: unknown): SymbolEntry[] {
	const nodes = (json as { nodes?: unknown } | null)?.nodes;
	if (!Array.isArray(nodes)) return [];
	const out: SymbolEntry[] = [];
	nodes.forEach((n, i) => {
		const node = n as { type?: unknown; text?: unknown } | null;
		if (node?.type !== 'text' || typeof node.text !== 'string') return;
		const label = node.text.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? '';
		if (label) out.push({ kind: 'Canvas', label, line: i });
	});
	return out;
}

/** Only the headings of one note's cache (the vault-headings mode never lists other kinds). */
export function headingEntries(cache: CachedMetadata | null, types: SymbolTypes = DEFAULT_SYMBOL_TYPES): SymbolEntry[] {
	if (!cache || !types.headings) return [];
	return (cache.headings ?? []).map((h) => ({ kind: `H${h.level}`, label: h.heading, line: h.position.start.line, level: h.level }));
}

/** The mode a query opens with its leading trigger character, or null for a plain search. */
export function parseSymbolTrigger(query: string, triggers: SymbolTriggers = DEFAULT_SYMBOL_TRIGGERS): TriggerMatch | null {
	const modes: [SymbolMode, string][] = [
		['headings', triggers.headings],
		['selectedNote', triggers.selectedNote],
		['activeEditor', triggers.activeEditor],
	];
	let best: TriggerMatch | null = null;
	for (const [mode, trigger] of modes) {
		if (!trigger || !query.startsWith(trigger)) continue;
		if (!best || trigger.length > best.trigger.length) best = { mode, trigger, term: query.slice(trigger.length) };
	}
	return best;
}

/** Rank of `needle` inside `hay` (both folded): 0 when it is a prefix, 1 when it occurs later,
 * 2 for a subsequence, -1 when absent. */
function matchRank(hay: string, needle: string): number {
	if (!needle) return 0;
	const at = hay.indexOf(needle);
	if (at === 0) return 0;
	if (at > 0) return 1;
	let i = 0;
	for (const ch of hay) {
		if (ch === needle[i]) i++;
		if (i === needle.length) return 2;
	}
	return -1;
}

/** Entries whose label matches `term` (case/diacritic-insensitive): prefix, substring, then
 * subsequence matches; ties keep line order. */
export function filterSymbols(entries: SymbolEntry[], term: string): SymbolEntry[] {
	const needle = fold(term.trim()).text;
	if (!needle) return [...entries];
	const scored: { entry: SymbolEntry; rank: number; index: number }[] = [];
	for (let index = 0; index < entries.length; index++) {
		const rank = matchRank(fold(entries[index].label).text, needle);
		if (rank >= 0) scored.push({ entry: entries[index], rank, index });
	}
	scored.sort((a, b) => a.rank - b.rank || a.index - b.index);
	return scored.map((s) => s.entry);
}

/** Heading nesting depths for outline mode: each heading's depth counts the open ancestor levels
 * above it; other symbols take the depth of the heading they sit under. */
export function outlineDepths(entries: SymbolEntry[]): number[] {
	const stack: number[] = [];
	return entries.map((e) => {
		if (e.level !== undefined) {
			while (stack.length && stack[stack.length - 1] >= e.level) stack.pop();
			const depth = stack.length;
			stack.push(e.level);
			return depth;
		}
		return stack.length;
	});
}

const BADGE: Record<string, Hit['badge']> = { H1: 'H1', H2: 'H2', H3: 'H3', H4: 'H3', H5: 'H3', H6: 'H3', Tag: 'Tag' };

/** The result rows for symbol mode: one row per matching symbol, `line` pointing at it. */
export function symbolHits(sections: SymbolSection[], term: string, outline: SymbolOutlineSetting = 'flat'): Hit[] {
	const hits: Hit[] = [];
	const needle = fold(term.trim()).text;
	for (const { file, entries } of sections) {
		const matched = new Set(filterSymbols(entries, term));
		if (!matched.size) continue;
		const depths = outline === 'outline' ? outlineDepths(entries) : [];
		entries.forEach((entry, index) => {
			if (!matched.has(entry)) return;
			const titleNorm = fold(entry.label).text;
			const at = needle ? titleNorm.indexOf(needle) : -1;
			hits.push({
				path: file.path,
				title: entry.label,
				titleNorm,
				tier: 1,
				score: 0,
				badge: BADGE[entry.kind] ?? 'Link',
				titleRanges: at >= 0 ? [[at, at + needle.length]] : [],
				heading: null,
				excerpt: null,
				line: entry.line,
				isGhost: false,
				ghostRefs: 0,
				similarCount: 0,
				expanded: false,
				fuzzy: false,
				symbolKind: entry.kind,
				symbolDepth: depths[index] ?? 0,
			});
		});
	}
	return hits;
}
