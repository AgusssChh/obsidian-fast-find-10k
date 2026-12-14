// Symbol navigator of one note (Alt+O): the note's symbols filtered by the `symbolTypes` setting,
// presented flat or indented by heading level (`symbolOutline`). Canvas notes list their text nodes.

import { type App, type TFile, FuzzySuggestModal, Notice } from 'obsidian';
import { open } from '../actions';
import { DEFAULT_SYMBOL_TYPES, type SymbolOutlineSetting, type SymbolTypes } from '../settings';
import { canvasNodeEntries, outlineDepths, symbolEntries, type SymbolEntry } from './symbol-search';

export { symbolEntries };
export type { SymbolEntry };

export interface SymbolPickerOptions {
	types?: SymbolTypes;
	outline?: SymbolOutlineSetting;
	onChosen?: () => void;
}

export class SymbolPicker extends FuzzySuggestModal<SymbolEntry> {
	private items: SymbolEntry[] = [];
	private types: SymbolTypes;
	constructor(app: App, private file: TFile, private options: SymbolPickerOptions = {}) {
		super(app);
		this.types = { ...DEFAULT_SYMBOL_TYPES, ...(options.types ?? {}) };
		this.setPlaceholder(`Symbols in ${file.basename}`);
		if (file.extension === 'canvas') {
			void this.loadCanvas();
		} else {
			this.items = this.arrange(symbolEntries(app.metadataCache.getFileCache(file), this.types));
		}
	}

	private async loadCanvas(): Promise<void> {
		if (!this.types.canvasNodes) return;
		try {
			this.items = canvasNodeEntries(JSON.parse(await this.app.vault.read(this.file)));
			// the canvas read settles after the modal opened: refresh the list with the loaded nodes
			this.inputEl?.dispatchEvent(new Event('input'));
		} catch (e) {
			new Notice(`Fast Find 10K: could not read ${this.file.path} (${String(e)})`);
		}
	}

	/** Outline mode indents each symbol by its heading nesting depth (the label carries the indent
	 * since the suggestion row is plain text). */
	private arrange(entries: SymbolEntry[]): SymbolEntry[] {
		if (this.options.outline !== 'outline') return entries;
		const depths = outlineDepths(entries);
		return entries.map((e, i) => ({ ...e, label: `${'  '.repeat(depths[i])}${e.label}` }));
	}

	getItems(): SymbolEntry[] { return this.items; }
	getItemText(item: SymbolEntry): string { return `${item.kind} · ${item.label.trim()} · line ${item.line + 1}`; }
	onChooseItem(item: SymbolEntry, evt: MouseEvent | KeyboardEvent): void {
		this.options.onChosen?.();
		void open(this.app, { path: this.file.path, line: item.line, heading: null }, evt.ctrlKey || evt.metaKey ? 'tab' : 'same').catch(e => new Notice(String(e)));
	}
}
