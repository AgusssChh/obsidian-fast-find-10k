import { type App, type TFile, FuzzySuggestModal, Notice, type CachedMetadata } from 'obsidian';
import { open } from '../actions';

export interface SymbolEntry { kind: string; label: string; line: number; }
export function symbolsFromCache(cache: CachedMetadata | null): SymbolEntry[] {
	if (!cache) return [];
	const entries: SymbolEntry[] = [];
	for (const h of cache.headings ?? []) entries.push({ kind: `H${h.level}`, label: h.heading, line: h.position.start.line });
	for (const t of cache.tags ?? []) entries.push({ kind: 'Tag', label: t.tag, line: t.position.start.line });
	for (const l of cache.links ?? []) entries.push({ kind: 'Link', label: l.original, line: l.position.start.line });
	for (const e of cache.embeds ?? []) entries.push({ kind: 'Embed', label: e.original, line: e.position.start.line });
	for (const [id,b] of Object.entries(cache.blocks ?? {})) entries.push({ kind: 'Block', label: `^${id}`, line: b.position.start.line });
	return entries.sort((a,b) => a.line - b.line || a.kind.localeCompare(b.kind));
}

export class SymbolPicker extends FuzzySuggestModal<SymbolEntry> {
	private items: SymbolEntry[];
	constructor(app: App, private file: TFile, private onChosen?: () => void) {
		super(app);
		this.items = symbolsFromCache(app.metadataCache.getFileCache(file));
		this.setPlaceholder(`Symbols in ${file.basename}`);
	}
	getItems(): SymbolEntry[] { return this.items; }
	getItemText(item: SymbolEntry): string { return `${item.kind} · ${item.label} · line ${item.line + 1}`; }
	onChooseItem(item: SymbolEntry, evt: MouseEvent | KeyboardEvent): void {
		this.onChosen?.();
		void open(this.app, { path: this.file.path, line: item.line, heading: null }, evt.ctrlKey || evt.metaKey ? 'tab' : 'same').catch(e => new Notice(String(e)));
	}
}
