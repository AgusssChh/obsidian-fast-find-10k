// The plugin's settings tab. On Obsidian 1.13+ the tab is declarative (`getSettingDefinitions`,
// so every setting is found by the settings search); older versions get the same tab rendered
// with the `Setting` API (`legacyDisplay`). Ranking changes go to the engine at once; ignored
// globs rebuild the index after a 1 s pause; keys apply on the next modal open.

import { type App, Notice, Platform, PluginSettingTab, requireApiVersion, Setting, type SettingDefinition, type SettingDefinitionItem } from 'obsidian';
import { validateBinding } from './keys';
import type FastFindPlugin from './main';
import type { PartialMode, Weights } from './protocol';
import { DEFAULT_FORMAT_INDEXING, DEFAULT_FORMAT_WEIGHTS, DEFAULT_KEYMAP, DEFAULT_SYMBOL_TYPES, DEFAULT_SYMBOL_TRIGGERS, DEFAULT_WEIGHTS, fontScaleFactor, sanitizeTrigger, type FormatIndexing, type FormatWeights, type FuzzySetting, type KeyHintsSetting, type Keymap, type SemanticSetting, type SimilarPanelSetting, type SymbolOutlineSetting, type SymbolTypes, type SymbolTriggers } from './settings';
import { helpGroups } from './ui/help';

const WEIGHT_NAMES: Record<keyof Weights, string> = {
	title: 'Title',
	alias: 'Alias',
	h1: 'Heading 1',
	h2: 'Heading 2',
	h3: 'Heading 3',
	tag: 'Tag',
	link: 'Link text',
	path: 'Path segment',
	body: 'Body',
	property: 'Property (frontmatter)',
};

const FORMAT_NAMES: Record<keyof FormatWeights, string> = {
	note: 'Notes',
	base: 'Bases',
	canvas: 'Canvas',
	drawing: 'Excalidraw drawings',
	pdf: 'PDF',
	image: 'Images',
	office: 'Office documents',
	other: 'Other attachments',
};

const SYMBOL_TYPE_NAMES: Record<keyof SymbolTypes, string> = {
	headings: 'Headings',
	tags: 'Tags',
	links: 'Links',
	embeds: 'Embeds',
	blocks: 'Block references',
	canvasNodes: 'Canvas nodes',
	linkSubpaths: 'Link subpaths ([[Note#Heading]])',
};

const TRIGGER_NAMES: Record<keyof SymbolTriggers, string> = {
	headings: 'Headings trigger (vault)',
	selectedNote: 'Selected-note trigger',
	activeEditor: 'Active-editor trigger',
};

const lines = (v: string) =>
	v
		.split('\n')
		.map((l) => l.trim())
		.filter((l) => l.length > 0);

type ListKey = 'ignoredGlobs' | 'downrankedFolders' | 'optionalTerms' | 'synonyms';
/** Settings edited as one entry per line. */
const LIST_KEYS: ReadonlySet<string> = new Set<ListKey>(['ignoredGlobs', 'downrankedFolders', 'optionalTerms', 'synonyms']);
/** Plain settings the engine must hear about at once. */
const RANKING_KEYS: ReadonlySet<string> = new Set(['chineseWordSplit', 'fuzzy', 'fuzzyMinScore', 'partial', 'minSimilarity']);

export class FastFindSettingTab extends PluginSettingTab {
	private readonly plugin: FastFindPlugin;

	constructor(app: App, plugin: FastFindPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		if (requireApiVersion('1.13.0')) {
			super.display(); // renders getSettingDefinitions()
			return;
		}
		this.legacyDisplay();
	}

	private legacyDisplay(): void {
		const { containerEl } = this;
		containerEl.empty();
		this.indexing(containerEl);
		this.symbols(containerEl);
		this.documents(containerEl);
		this.ranking(containerEl);
		this.semantic(containerEl);
		this.behaviour(containerEl);
		this.keys(containerEl);
		this.debug(containerEl);
	}

	private get s() {
		return this.plugin.settings;
	}

	// ---- declarative tab (Obsidian 1.13+) ----

	getSettingDefinitions(): SettingDefinitionItem[] {
		const labels = new Map(helpGroups(this.s.keymap).flatMap((g) => g.rows.map((r) => [r.action, r.label])));
		const weights: SettingDefinition[] = (Object.keys(DEFAULT_WEIGHTS) as (keyof Weights)[]).map((k) => ({
			name: `${WEIGHT_NAMES[k]} weight`,
			desc: k === 'body' ? `Default ${DEFAULT_WEIGHTS[k]}. 0 turns the field off.` : `Default ${DEFAULT_WEIGHTS[k]}.`,
			control: { type: 'slider', key: `weights.${k}`, min: 0, max: 150, step: 5 },
		}));
		const keys: SettingDefinition[] = (Object.keys(DEFAULT_KEYMAP) as (keyof Keymap)[]).map((action) => ({
			name: labels.get(action) ?? action,
			aliases: ['key', 'shortcut', 'hotkey'],
			control: {
				type: 'text',
				key: `keymap.${action}`,
				validate: (v: string) => validateBinding(this.s.keymap, action, v.trim(), Platform.isMacOS) ?? undefined,
			},
		}));
		const formatIndexing: SettingDefinition[] = (Object.keys(DEFAULT_FORMAT_INDEXING) as (keyof FormatIndexing)[]).map((kind) => ({
			name: `Index ${FORMAT_NAMES[kind]}`,
			desc: 'Untick to leave this file type out of the search index. Rebuilds 1 s after the change.',
			control: { type: 'toggle', key: `indexFormats.${kind}` },
		}));
		const symbolTypes: SettingDefinition[] = (Object.keys(DEFAULT_SYMBOL_TYPES) as (keyof SymbolTypes)[]).map((kind) => ({
			name: SYMBOL_TYPE_NAMES[kind],
			desc: 'Listed by the symbol picker (Alt+O) and the symbol modes of the search.',
			control: { type: 'toggle', key: `symbolTypes.${kind}` },
		}));
		const symbolTriggers: SettingDefinition[] = (Object.keys(DEFAULT_SYMBOL_TRIGGERS) as (keyof SymbolTriggers)[]).map((mode) => ({
			name: TRIGGER_NAMES[mode],
			desc: `Query prefix that opens this symbol mode (${mode === 'headings' ? 'all headings in the vault' : mode === 'selectedNote' ? 'symbols in the selected note' : 'symbols in the active note'}). One character; empty disables it.`,
			control: { type: 'text', key: `symbolTriggers.${mode}` },
		}));
		return [
			{
				type: 'group',
				heading: 'Indexing',
				items: [
					{
						name: 'Ignored folders and globs',
						desc: 'One per line, in addition to Obsidian\'s "Excluded files" (e.g. Archive/ or **/drafts/*). The index rebuilds 1 s after the last edit.',
						control: { type: 'textarea', key: 'ignoredGlobs' },
					},
					{ name: 'Downranked folders', desc: 'One per line. Notes in these folders score × 0.3.', control: { type: 'textarea', key: 'downrankedFolders' } },
					...formatIndexing,
					{ name: 'Rebuild index', desc: 'Drops the note cache and re-reads every note.', action: () => void this.plugin.rebuildIndex() },
				],
			},
			{
				type: 'group',
				heading: 'Symbols',
				items: [
					...symbolTypes,
					...symbolTriggers,
					{
						name: 'Symbol outline',
						desc: 'Flat list, or headings indented by level in the symbol picker and search symbol modes.',
						control: { type: 'dropdown', key: 'symbolOutline', options: { flat: 'Flat list', outline: 'Indented outline' } },
					},
				],
			},
			{
				type: 'group',
				heading: 'Documents and OCR (desktop)',
				items: [
					{ name: 'Document search', desc: 'Enable after configuring the local helper. Reload Obsidian after editing extraction settings.', control: { type: 'toggle', key: 'documentSearch' } },
					{ name: 'Python executable', desc: 'Absolute path to Python in your extraction environment, or python on PATH.', control: { type: 'text', key: 'documentPython' } },
					{ name: 'Extractor script', desc: 'Absolute path to extract.py from the source package.', control: { type: 'text', key: 'documentHelper' } },
					{ name: 'Extraction backend', control: { type: 'dropdown', key: 'documentBackend', options: { xberg: 'Xberg', docling: 'Docling' } } },
					{ name: 'OCR policy', control: { type: 'dropdown', key: 'documentOcr', options: { auto: 'Automatic', off: 'Off', force: 'Forced' } } },
					{ name: 'OCR language', desc: 'OCR language codes, comma-separated (e.g. eng,spa or zh,en).', control: { type: 'text', key: 'documentLanguage' } },
					{ name: 'Document timeout (seconds)', control: { type: 'slider', key: 'documentTimeout', min: 10, max: 1800, step: 10 } },
					{ name: 'Parallel extraction workers', desc: 'More workers consume more memory. Reload to apply.', control: { type: 'slider', key: 'documentConcurrency', min: 1, max: 4, step: 1 } },
					{ name: 'Threads per worker', control: { type: 'slider', key: 'documentThreads', min: 1, max: 8, step: 1 } },
					{ name: 'Maximum document size (MB)', control: { type: 'slider', key: 'documentMaxMB', min: 1, max: 2048, step: 1 } },
					{ name: 'Cache only', desc: 'Do not extract uncached documents.', control: { type: 'toggle', key: 'documentCacheOnly' } },
					{ name: 'Retry failed documents', desc: 'Rebuild search index, preserving the persistent extraction cache.', action: () => void this.plugin.rebuildIndex() },
				],
			},
			{
				type: 'group',
				heading: 'Ranking',
				items: [
					{ name: 'Chinese word splitting', desc: 'Use Chromium ICU word segmentation for unquoted Chinese queries. Quote a phrase to require contiguous characters. No CodeMirror plugin required.', control: { type: 'toggle', key: 'chineseWordSplit' } },
					...weights,
					...(Object.keys(DEFAULT_FORMAT_WEIGHTS) as (keyof FormatWeights)[]).map((k) => ({
						name: `${FORMAT_NAMES[k]} format weight`,
						desc: 'Score multiplier: 1 = neutral, below 1 downranks, above 1 boosts.',
						control: { type: 'slider' as const, key: `formatWeights.${k}`, min: 0, max: 3, step: 0.1 },
					})),
					{
						name: 'Reset format weights',
						desc: 'Back to neutral (1) for every format.',
						searchable: false,
						action: () => {
							this.s.formatWeights = { ...DEFAULT_FORMAT_WEIGHTS };
							this.saveRanking();
							this.update();
						},
					},
					{
						name: 'Reset weights',
						desc: 'Back to the defaults.',
						searchable: false,
						action: () => {
							this.s.weights = { ...DEFAULT_WEIGHTS };
							this.saveRanking();
							this.update();
						},
					},
					{
						name: 'Fuzzy typo tolerance',
						desc: 'Off: only the typed words (and their prefixes). Normal: one typo at 6–9 letters, two at 10+. Loose: one more typo each.',
						control: { type: 'dropdown', key: 'fuzzy', options: { off: 'Off', normal: 'Normal', loose: 'Loose' } },
					},
					{
						name: 'Minimum fuzzy match quality',
						desc: 'A row whose word matched only with a typo is dropped below this quality (the number Ctrl+R prints as "fuzzy 0.62"; such rows carry a "fuzzy" pill). Default 0.58; raise it to see fewer loose matches.',
						control: { type: 'slider', key: 'fuzzyMinScore', min: 0.5, max: 0.9, step: 0.01 },
					},
					{
						name: 'Partial-match tier',
						desc: 'Notes matching only some of the words.',
						control: { type: 'dropdown', key: 'partial', options: { whenFew: 'Only when few results', always: 'Always', never: 'Never' } },
					},
					{
						name: 'Optional words (never required)',
						desc: 'One per line. A query word on this list need not match; where it does, it still adds to the score, but the preview does not highlight it. An empty box means no optional words. Default: a an the of to in on i.',
						control: { type: 'textarea', key: 'optionalTerms' },
					},
					{
						name: 'Abbreviations and synonyms',
						desc: 'One group per line, members separated by commas (the first may end in a colon). Typing a single-word member also finds the others: with "oss: open source, open-source software", the query oss matches notes with OSS, "open source" or "open-source software" in the title, headings or body. Several-word members are found, not expanded: "open source" does not search for oss.',
						aliases: ['synonym', 'abbreviation', 'expansion'],
						control: { type: 'textarea', key: 'synonyms', placeholder: 'oss: open source, open-source software\nk8s: kubernetes' },
					},
					{
						name: 'Dictionary note',
						desc: 'Path of a note in this vault (for example "Dictionary.md") whose lines "english: español, español" join the abbreviations above, so the list can be kept in Obsidian. Headings, blank lines and lines without a colon are ignored; list markers are fine. Reloaded when the note is edited.',
						aliases: ['translation', 'language'],
						control: { type: 'text', key: 'dictionaryFile', placeholder: 'Dictionary.md' },
					},
					{
						name: 'Spanish words on at startup (English ↔ Spanish)',
						desc: 'Language expansion adds a compact built-in English–Spanish starter list and the dictionary note to the abbreviations, both directions: school finds escuela, house finds casa, and casa finds house. Accents are folded. In the search, Ctrl+L (the "languages" key) switches it on or off for the session; this toggle sets the state at startup. Off by default.',
						aliases: ['language', 'español', 'translation'],
						control: { type: 'toggle', key: 'languagesEs' },
					},
				],
			},
			{
				type: 'group',
				heading: 'Semantic',
				items: [
					{
						name: 'Use Smart Connections embeddings',
						desc: 'Semantic results and similar notes from the Smart Connections plugin, when it is installed.',
						control: { type: 'toggle', key: 'useSmartConnections' },
					},
					{
						name: 'Minimum similarity shown',
						desc: 'Cosine score for the similar-notes panel (note to note), as Smart Connections shows it. Default 0.70.',
						control: { type: 'slider', key: 'minSimilarity', min: 0.5, max: 0.95, step: 0.01 },
					},
					{
						name: 'Minimum similarity for semantic results',
						desc: 'Cosine floor for the semantic tier (Ctrl+S or automatic) and the create guard. A short query sits further from a note than two notes from each other, so this is lower: typical top hits score 0.65–0.8. Default 0.60.',
						control: { type: 'slider', key: 'semanticMinSimilarity', min: 0.3, max: 0.95, step: 0.01 },
					},
					{
						name: 'Semantic tier',
						desc: 'Smart Connections neighbours of the query as the last group. Always: after every query (a few ms). When few results: only with fewer than the "few results" threshold of full matches. On demand: Ctrl+S.',
						control: { type: 'dropdown', key: 'semantic', options: { always: 'Always', auto: 'Only when few results', onDemand: 'On demand only (Ctrl+S)', never: 'Never' } },
					},
				],
			},
			{
				type: 'group',
				heading: 'Behaviour',
				items: [
					{ name: 'Create guard', desc: 'Before creating a note, show existing notes with a similar name ("Already have?").', control: { type: 'toggle', key: 'createGuard' } },
					{ name: 'Preview open by default', desc: 'On desktop. Ctrl+P toggles it in the search.', control: { type: 'toggle', key: 'previewOpen' } },
					{
						name: 'Preview open by default on mobile',
						desc: 'On a phone or tablet the preview starts open (default) or closed; the "preview" pill in the search toggles it. Applies to "resume last" too.',
						control: { type: 'toggle', key: 'previewOpenMobile' },
					},
					{
						name: 'Text size',
						desc: "Results, preview and similar notes as a percentage of the theme's size (80–130, default 100). The input, pills and footer keep the theme size; phones and tablets cap at 120 %. Applies the next time the search opens.",
						control: { type: 'slider', key: 'fontScale', min: 80, max: 130, step: 5 },
					},
					{
						name: 'Text size sample',
						desc: 'The search line, a result row and a preview line at the size above; it follows the slider as you drag.',
						render: (setting) => this.renderSample(setting),
					},
					{
						name: 'Ribbon icon',
						desc: 'A search icon in the left ribbon (the drawer on mobile) that opens the search, for vaults with no hotkey to spare.',
						control: { type: 'toggle', key: 'ribbonIcon' },
					},
					{
						name: 'Similar notes panel',
						desc: 'The "similar notes · possible duplicates" panel under the preview and the "N similar" pill on results. Title similarity always; Smart Connections adds vector neighbours. "Desktop only" hides it on phones and tablets.',
						control: { type: 'dropdown', key: 'similarPanel', options: { always: 'Always', desktop: 'Desktop only', never: 'Never' } },
					},
					{
						name: 'Key hints in the footer',
						desc: 'The shortcut line under the results. "Desktop only" hides it on phones and tablets, which have no keyboard shortcuts.',
						control: { type: 'dropdown', key: 'keyHints', options: { desktop: 'Desktop only', always: 'Always', never: 'Never' } },
					},
				],
			},
			{
				type: 'group',
				heading: 'Keys',
				items: [
					{ name: 'Keys', desc: 'Like Mod+Shift+Enter (Mod is Cmd on macOS, Ctrl elsewhere). Applies the next time the search opens.', searchable: false },
					...keys,
					{
						name: 'Reset keys',
						desc: 'Back to the default bindings.',
						searchable: false,
						action: () => {
							this.s.keymap = { ...DEFAULT_KEYMAP };
							this.save();
							this.update();
						},
					},
				],
			},
			{
				type: 'group',
				heading: 'Debug',
				items: [
					{ name: 'Show "why ranked" by default', desc: 'The score breakdown under each result (toggle in the search with its key).', control: { type: 'toggle', key: 'debugByDefault' } },
					{ name: 'Log engine timings', desc: 'One console line per search, plus index and vector load summaries.', control: { type: 'toggle', key: 'logTimings' } },
					{ name: 'Clear frecency', desc: 'Forgets which notes you opened and from which queries.', action: () => void this.clearFrecency() },
				],
			},
		];
	}

	/** Declarative controls read through here: dotted keys reach into weights/keymap, lists are one entry per line. */
	getControlValue(key: string): unknown {
		if (key === 'languagesEs') return this.s.languages.includes('es');
		if (LIST_KEYS.has(key)) return (this.s[key as ListKey] as string[]).join('\n');
		if (key.startsWith('weights.')) return this.s.weights[key.slice(8) as keyof Weights];
		if (key.startsWith('formatWeights.')) return this.s.formatWeights[key.slice(14) as keyof FormatWeights];
		if (key.startsWith('keymap.')) return this.s.keymap[key.slice(7) as keyof Keymap];
		if (key.startsWith('indexFormats.')) return this.s.indexFormats[key.slice(13) as keyof FormatIndexing];
		if (key.startsWith('symbolTypes.')) return this.s.symbolTypes[key.slice(12) as keyof SymbolTypes];
		if (key.startsWith('symbolTriggers.')) return this.s.symbolTriggers[key.slice(15) as keyof SymbolTriggers];
		return (this.s as unknown as Record<string, unknown>)[key];
	}

	setControlValue(key: string, value: unknown): void {
		if (key === 'languagesEs') {
			this.s.languages = value ? [...this.s.languages.filter((l) => l !== 'es'), 'es'] : this.s.languages.filter((l) => l !== 'es');
			return this.saveRanking();
		}
		if (LIST_KEYS.has(key)) {
			(this.s as unknown as Record<string, string[]>)[key] = lines(String(value ?? ''));
			if (key === 'ignoredGlobs') {
				this.save();
				return this.plugin.scheduleIgnoredRebuild();
			}
			return this.saveRanking();
		}
		if (key.startsWith('weights.')) {
			const n = Number(value);
			this.s.weights[key.slice(8) as keyof Weights] = Number.isFinite(n) ? Math.min(150, Math.max(0, Math.round(n))) : 0;
			return this.saveRanking();
		}
		if (key.startsWith('formatWeights.')) {
			const n = Number(value);
			this.s.formatWeights[key.slice(14) as keyof FormatWeights] = Number.isFinite(n) ? Math.min(3, Math.max(0, n)) : 1;
			return this.saveRanking();
		}
		if (key.startsWith('indexFormats.')) {
			this.s.indexFormats[key.slice(13) as keyof FormatIndexing] = Boolean(value);
			this.save();
			return this.plugin.scheduleIgnoredRebuild();
		}
		if (key.startsWith('symbolTypes.')) {
			this.s.symbolTypes[key.slice(12) as keyof SymbolTypes] = Boolean(value);
			return this.save();
		}
		if (key.startsWith('symbolTriggers.')) {
			this.s.symbolTriggers[key.slice(15) as keyof SymbolTriggers] = sanitizeTrigger(String(value ?? ''));
			return this.save();
		}
		if (key.startsWith('keymap.')) {
			this.s.keymap[key.slice(7) as keyof Keymap] = String(value ?? '').trim();
			return this.save();
		}
		if (key === 'dictionaryFile') {
			this.s.dictionaryFile = String(value ?? '').trim();
			this.save();
			void this.plugin.reloadDictionary().then((n) => {
				if (this.s.dictionaryFile) new Notice(`Fast Find 10K: ${n} dictionary lines loaded`);
			});
			return;
		}
		(this.s as unknown as Record<string, unknown>)[key] = value;
		if (RANKING_KEYS.has(key)) this.saveRanking();
		else this.save();
		if (key === 'ribbonIcon') this.plugin.applyRibbon();
		if (key === 'fontScale') this.applyFontScale();
	}

	/** The slider moved: the sample and any open search follow at once. The sample is looked up
	 * in the tab's container rather than kept in a field, since the declarative tab may re-attach
	 * a row it rendered earlier instead of calling `render` again. */
	private applyFontScale(): void {
		const scale = String(fontScaleFactor(this.s.fontScale, Platform.isMobile));
		for (const el of Array.from(this.containerEl.querySelectorAll<HTMLElement>('.ff10k-sample'))) el.setCssProps({ '--ff10k-scale': scale });
		this.plugin.applyFontScale();
	}

	/** A miniature of the modal built from its own classes (bar, tier label, two rows, two preview
	 * lines), so the sample always renders exactly what styles.css does at the chosen size. */
	private renderSample(setting: Setting): void {
		setting.settingEl.addClass('ff10k-sample-row');
		const box = setting.settingEl.createDiv({ cls: 'ff10k-sample' });
		const bar = box.createDiv({ cls: 'ff10k-bar' });
		bar.createEl('input', { cls: 'ff10k-input', type: 'text', value: 'delta lake', attr: { readonly: '', tabindex: '-1' } });
		bar.createSpan({ cls: 'ff10k-pill is-active', text: 'all' });
		bar.createSpan({ cls: 'ff10k-status', text: '30 / 17,782 · 7 ms' });
		const results = box.createDiv({ cls: 'ff10k-results' });
		results.createDiv({ cls: 'ff10k-tier', text: 'Titles' });
		const row = results.createDiv({ cls: 'ff10k-row is-selected' });
		const main = row.createDiv({ cls: 'ff10k-row-main' });
		main.createSpan({ cls: 'ff10k-badge ff10k-badge-t1', text: 'title' });
		const title = main.createSpan({ cls: 'ff10k-title' });
		title.createSpan({ cls: 'ff10k-hl', text: 'Delta Lake' });
		title.appendText(' table format');
		main.createSpan({ cls: 'ff10k-folder', text: 'Docs/duckdb' });
		main.createSpan({ cls: 'ff10k-similar-badge', text: '3 similar' });
		const row2 = results.createDiv({ cls: 'ff10k-row' });
		const main2 = row2.createDiv({ cls: 'ff10k-row-main' });
		main2.createSpan({ cls: 'ff10k-badge ff10k-badge-t3', text: 'body' });
		main2.createSpan({ cls: 'ff10k-title', text: 'databricks-setup' });
		const ex = main2.createSpan({ cls: 'ff10k-excerpt' });
		ex.appendText('only available on ');
		ex.createSpan({ cls: 'ff10k-hl', text: 'Delta' });
		ex.appendText(' tables');
		main2.createSpan({ cls: 'ff10k-folder', text: 'Docs/dbt' });
		const preview = box.createDiv({ cls: 'ff10k-preview' });
		preview.createDiv({ cls: 'ff10k-line ff10k-h2', text: 'Supported functionality' });
		const line = preview.createDiv({ cls: 'ff10k-line ff10k-hit' });
		line.appendText('Most features are supported, some only on ');
		line.createEl('mark', { text: 'Delta Lake' });
		line.appendText('.');
		this.applyFontScale();
	}

	private async clearFrecency(): Promise<void> {
		const frecency = this.plugin.frecency;
		if (!frecency) return void new Notice('Fast Find 10K: still starting, try again in a moment');
		try {
			await frecency.clear();
			new Notice('Fast Find 10K: frecency cleared');
		} catch (e) {
			new Notice(`Fast Find 10K: clearing frecency failed (${String(e)})`);
		}
	}

	// ---- imperative tab (Obsidian < 1.13) ----

	private save(): void {
		void this.plugin.saveSettings();
	}

	/** Saves and hands the ranking settings to the engine. */
	private saveRanking(): void {
		this.save();
		this.plugin.applyEngineConfig();
	}

	private indexing(el: HTMLElement): void {
		new Setting(el).setName('Indexing').setHeading();
		new Setting(el)
			.setName('Ignored folders and globs')
			.setDesc('One per line, in addition to Obsidian\'s "Excluded files" (e.g. Archive/ or **/drafts/*). The index rebuilds 1 s after the last edit.')
			.addTextArea((t) =>
				t.setValue(this.s.ignoredGlobs.join('\n')).onChange((v) => {
					this.s.ignoredGlobs = lines(v);
					this.save();
					this.plugin.scheduleIgnoredRebuild();
				}),
			);
		new Setting(el)
			.setName('Downranked folders')
			.setDesc('One per line. Notes in these folders score × 0.3.')
			.addTextArea((t) =>
				t.setValue(this.s.downrankedFolders.join('\n')).onChange((v) => {
					this.s.downrankedFolders = lines(v);
					this.saveRanking();
				}),
			);
		for (const k of Object.keys(DEFAULT_FORMAT_INDEXING) as (keyof FormatIndexing)[]) {
			new Setting(el)
				.setName(`Index ${FORMAT_NAMES[k]}`)
				.setDesc('Untick to leave this file type out of the search index. Rebuilds 1 s after the change.')
				.addToggle((t) =>
					t.setValue(this.s.indexFormats[k]).onChange((v) => {
						this.s.indexFormats[k] = v;
						this.save();
						this.plugin.scheduleIgnoredRebuild();
					}),
				);
		}
		new Setting(el)
			.setName('Rebuild index')
			.setDesc('Drops the note cache and re-reads every note.')
			.addButton((b) => b.setButtonText('Rebuild index').onClick(() => void this.plugin.rebuildIndex()));
	}

	private symbols(el: HTMLElement): void {
		new Setting(el).setName('Symbols').setHeading();
		for (const k of Object.keys(DEFAULT_SYMBOL_TYPES) as (keyof SymbolTypes)[]) {
			new Setting(el)
				.setName(SYMBOL_TYPE_NAMES[k])
				.setDesc('Listed by the symbol picker (Alt+O) and the symbol modes of the search.')
				.addToggle((t) =>
					t.setValue(this.s.symbolTypes[k]).onChange((v) => {
						this.s.symbolTypes[k] = v;
						this.save();
					}),
				);
		}
		for (const k of Object.keys(DEFAULT_SYMBOL_TRIGGERS) as (keyof SymbolTriggers)[]) {
			new Setting(el)
				.setName(TRIGGER_NAMES[k])
				.setDesc(
					`Query prefix that opens this symbol mode (${k === 'headings' ? 'all headings in the vault' : k === 'selectedNote' ? 'symbols in the selected note' : 'symbols in the active note'}). One character; empty disables it.`,
				)
				.addText((t) => {
					t.setPlaceholder(DEFAULT_SYMBOL_TRIGGERS[k]).setValue(this.s.symbolTriggers[k]).onChange((v) => {
						this.s.symbolTriggers[k] = sanitizeTrigger(v);
						this.save();
					});
				});
		}
		new Setting(el)
			.setName('Symbol outline')
			.setDesc('Flat list, or headings indented by level in the symbol picker and search symbol modes.')
			.addDropdown((d) =>
				d
					.addOptions({ flat: 'Flat list', outline: 'Indented outline' })
					.setValue(this.s.symbolOutline)
					.onChange((v) => {
						this.s.symbolOutline = v as SymbolOutlineSetting;
						this.save();
					}),
			);
	}

	private documents(el: HTMLElement): void {
		new Setting(el).setName('Documents and OCR (desktop)').setHeading();
		for (const [key, label] of [['documentSearch','Document search'],['documentCacheOnly','Cache only']] as const) {
			new Setting(el).setName(label).setDesc('Reload Obsidian after changing extraction settings.').addToggle(t => t.setValue(this.s[key]).onChange(v => { this.s[key] = v; this.save(); }));
		}
		for (const [key, label] of [['documentPython','Python executable'],['documentHelper','Extractor script (absolute path)'],['documentLanguage','OCR languages (comma-separated)']] as const) {
			new Setting(el).setName(label).addText(t => t.setValue(this.s[key]).onChange(v => { this.s[key] = v; this.save(); }));
		}
		new Setting(el).setName('Extraction backend').addDropdown(d => d.addOption('xberg','Xberg').addOption('docling','Docling').setValue(this.s.documentBackend).onChange(v => { this.s.documentBackend = v; this.save(); }));
		new Setting(el).setName('OCR policy').addDropdown(d => d.addOption('auto','Automatic').addOption('off','Off').addOption('force','Forced').setValue(this.s.documentOcr).onChange(v => { this.s.documentOcr = v; this.save(); }));
		new Setting(el).setName('Document timeout (seconds)').addSlider(t => t.setLimits(10,1800,10).setValue(this.s.documentTimeout).setDynamicTooltip().onChange(v => { this.s.documentTimeout = v; this.save(); }));
		for (const [key,label,min,max] of [['documentConcurrency','Parallel extraction workers',1,4],['documentThreads','Threads per worker',1,8],['documentMaxMB','Maximum document size (MB)',1,2048]] as const) {
			new Setting(el).setName(label).addSlider(t => t.setLimits(min,max,1).setValue(this.s[key]).setDynamicTooltip().onChange(v => { this.s[key] = v; this.save(); }));
		}
		new Setting(el).setName('Retry failed documents').addButton(b => b.setButtonText('Rebuild').onClick(() => void this.plugin.rebuildIndex()));
	}

	private ranking(el: HTMLElement): void {
		new Setting(el).setName('Ranking').setHeading();
		new Setting(el).setName('Chinese word splitting').addToggle(t => t.setValue(this.s.chineseWordSplit).onChange(v => { this.s.chineseWordSplit = v; this.saveRanking(); }));
		for (const k of Object.keys(DEFAULT_WEIGHTS) as (keyof Weights)[]) {
			new Setting(el)
				.setName(`${WEIGHT_NAMES[k]} weight`)
				.setDesc(k === 'body' ? `Default ${DEFAULT_WEIGHTS[k]}. 0 turns the field off.` : `Default ${DEFAULT_WEIGHTS[k]}.`)
				.addSlider((sl) =>
					sl
						.setLimits(0, 150, 5)
						.setValue(this.s.weights[k])
						.setDynamicTooltip()
						.onChange((v) => {
							this.s.weights[k] = v;
							this.saveRanking();
						}),
				);
		}
		new Setting(el).addButton((b) =>
			b.setButtonText('Reset weights').onClick(() => {
				this.s.weights = { ...DEFAULT_WEIGHTS };
				this.saveRanking();
				this.legacyDisplay();
			}),
		);
		for (const k of Object.keys(DEFAULT_FORMAT_WEIGHTS) as (keyof FormatWeights)[]) {
			new Setting(el)
				.setName(`${FORMAT_NAMES[k]} format weight`)
				.setDesc('Score multiplier: 1 = neutral, below 1 downranks, above 1 boosts.')
				.addSlider((sl) =>
					sl
						.setLimits(0, 3, 0.1)
						.setValue(this.s.formatWeights[k])
						.setDynamicTooltip()
						.onChange((v) => {
							this.s.formatWeights[k] = v;
							this.saveRanking();
						}),
				);
		}
		new Setting(el).addButton((b) =>
			b.setButtonText('Reset format weights').onClick(() => {
				this.s.formatWeights = { ...DEFAULT_FORMAT_WEIGHTS };
				this.saveRanking();
				this.legacyDisplay();
			}),
		);
		new Setting(el)
			.setName('Fuzzy typo tolerance')
			.setDesc('Off: only the typed words (and their prefixes). Normal: one typo at 6–9 letters, two at 10+. Loose: one more typo each.')
			.addDropdown((d) =>
				d
					.addOptions({ off: 'Off', normal: 'Normal', loose: 'Loose' })
					.setValue(this.s.fuzzy)
					.onChange((v) => {
						this.s.fuzzy = v as FuzzySetting;
						this.saveRanking();
					}),
			);
		new Setting(el)
			.setName('Minimum fuzzy match quality')
			.setDesc('A row whose word matched only with a typo is dropped below this quality (the number Ctrl+R prints as "fuzzy 0.62"; such rows carry a "fuzzy" pill). Default 0.58; raise it to see fewer loose matches.')
			.addSlider((sl) =>
				sl
					.setLimits(0.5, 0.9, 0.01)
					.setValue(this.s.fuzzyMinScore)
					.setDynamicTooltip()
					.onChange((v) => {
						this.s.fuzzyMinScore = v;
						this.saveRanking();
					}),
			);
		new Setting(el)
			.setName('Partial-match tier')
			.setDesc('Notes matching only some of the words.')
			.addDropdown((d) =>
				d
					.addOptions({ whenFew: 'Only when few results', always: 'Always', never: 'Never' })
					.setValue(this.s.partial)
					.onChange((v) => {
						this.s.partial = v as PartialMode;
						this.saveRanking();
					}),
			);
		new Setting(el)
			.setName('Optional words (never required)')
			.setDesc('One per line. A query word on this list need not match; where it does, it still adds to the score, but the preview does not highlight it. An empty box means no optional words. Default: a an the of to in on i.')
			.addTextArea((t) =>
				t.setValue(this.s.optionalTerms.join('\n')).onChange((v) => {
					this.s.optionalTerms = lines(v);
					this.saveRanking();
				}),
			);
		new Setting(el)
			.setName('Abbreviations and synonyms')
			.setDesc(
				'One group per line, members separated by commas (the first may end in a colon). Typing a single-word member also finds the others: with "oss: open source, open-source software", the query oss matches notes with OSS, "open source" or "open-source software" in the title, headings or body. Several-word members are found, not expanded: "open source" does not search for oss.',
			)
			.addTextArea((t) => {
				t.setPlaceholder('oss: open source, open-source software\nk8s: kubernetes');
				t.setValue(this.s.synonyms.join('\n')).onChange((v) => {
					this.s.synonyms = lines(v);
					this.saveRanking();
				});
			});
		new Setting(el)
			.setName('Dictionary note')
			.setDesc(
				'Path of a note in this vault (for example "Dictionary.md") whose lines "english: español, español" join the abbreviations above, so the list can be kept in Obsidian. Headings, blank lines and lines without a colon are ignored; list markers are fine. Reloaded when the note is edited.',
			)
			.addText((t) => {
				t.setPlaceholder('Dictionary.md');
				t.setValue(this.s.dictionaryFile).onChange((v) => {
					this.s.dictionaryFile = v.trim();
					this.save();
					void this.plugin.reloadDictionary().then((n) => {
						if (this.s.dictionaryFile) new Notice(`Fast Find 10K: ${n} dictionary lines loaded`);
					});
				});
			});
		new Setting(el)
			.setName('Spanish words on at startup (English ↔ Spanish)')
			.setDesc(
				'Language expansion adds a compact built-in English–Spanish starter list and the dictionary note to the abbreviations, both directions: school finds escuela, house finds casa, and casa finds house. Accents are folded. In the search, Ctrl+L (the "languages" key) switches it on or off for the session; this toggle sets the state at startup. Off by default.',
			)
			.addToggle((t) =>
				t.setValue(this.s.languages.includes('es')).onChange((v) => {
					this.s.languages = v ? [...this.s.languages.filter((l) => l !== 'es'), 'es'] : this.s.languages.filter((l) => l !== 'es');
					this.saveRanking();
				}),
			);
	}

	private semantic(el: HTMLElement): void {
		new Setting(el).setName('Semantic').setHeading();
		new Setting(el)
			.setName('Use Smart Connections embeddings')
			.setDesc('Semantic results and similar notes from the Smart Connections plugin, when it is installed.')
			.addToggle((t) =>
				t.setValue(this.s.useSmartConnections).onChange((v) => {
					this.s.useSmartConnections = v;
					this.save();
				}),
			);
		new Setting(el)
			.setName('Minimum similarity shown')
			.setDesc('Cosine score for the similar-notes panel (note to note), as Smart Connections shows it. Default 0.70.')
			.addSlider((sl) =>
				sl
					.setLimits(0.5, 0.95, 0.01)
					.setValue(this.s.minSimilarity)
					.setDynamicTooltip()
					.onChange((v) => {
						this.s.minSimilarity = v;
						this.saveRanking(); // the engine's similar-count pill uses the same floor
					}),
			);
		new Setting(el)
			.setName('Minimum similarity for semantic results')
			.setDesc('Cosine floor for the semantic tier (Ctrl+S or automatic) and the create guard; lower than the panel\'s, since a short query sits further from a note. Default 0.60.')
			.addSlider((sl) =>
				sl
					.setLimits(0.3, 0.95, 0.01)
					.setValue(this.s.semanticMinSimilarity)
					.setDynamicTooltip()
					.onChange((v) => {
						this.s.semanticMinSimilarity = v;
						this.save();
					}),
			);
		new Setting(el)
			.setName('Semantic tier')
			.addDropdown((d) =>
				d
					.addOptions({ always: 'Always', auto: 'Only when few results', onDemand: 'On demand only (Ctrl+S)', never: 'Never' })
					.setValue(this.s.semantic)
					.onChange((v) => {
						this.s.semantic = v as SemanticSetting;
						this.save();
					}),
			);
	}

	private behaviour(el: HTMLElement): void {
		new Setting(el).setName('Behaviour').setHeading();
		new Setting(el)
			.setName('Create guard')
			.setDesc('Before creating a note, show existing notes with a similar name ("Already have?").')
			.addToggle((t) =>
				t.setValue(this.s.createGuard).onChange((v) => {
					this.s.createGuard = v;
					this.save();
				}),
			);
		new Setting(el)
			.setName('Preview open by default')
			.setDesc('On desktop. Ctrl+P toggles it in the search.')
			.addToggle((t) =>
				t.setValue(this.s.previewOpen).onChange((v) => {
					this.s.previewOpen = v;
					this.save();
				}),
			);
		new Setting(el)
			.setName('Preview open by default on mobile')
			.setDesc('On a phone or tablet the preview starts open (default) or closed; the "preview" pill in the search toggles it. Applies to "resume last" too.')
			.addToggle((t) =>
				t.setValue(this.s.previewOpenMobile).onChange((v) => {
					this.s.previewOpenMobile = v;
					this.save();
				}),
			);
		new Setting(el)
			.setName('Text size')
			.setDesc("Results, preview and similar notes as a percentage of the theme's size (80–130, default 100). The input, pills and footer keep the theme size; phones and tablets cap at 120 %. Applies the next time the search opens.")
			.addSlider((sl) =>
				sl
					.setLimits(80, 130, 5)
					.setValue(this.s.fontScale)
					.setDynamicTooltip()
					.onChange((v) => {
						this.s.fontScale = v;
						this.save();
						this.applyFontScale();
					}),
			);
		this.renderSample(new Setting(el).setName('Text size sample').setDesc('The search line, a result row and a preview line at the size above.'));
		new Setting(el)
			.setName('Ribbon icon')
			.setDesc('A search icon in the left ribbon (the drawer on mobile) that opens the search.')
			.addToggle((t) =>
				t.setValue(this.s.ribbonIcon).onChange((v) => {
					this.s.ribbonIcon = v;
					this.save();
					this.plugin.applyRibbon();
				}),
			);
		new Setting(el)
			.setName('Similar notes panel')
			.setDesc('The "similar notes · possible duplicates" panel and the "N similar" pill. "Desktop only" hides them on phones and tablets.')
			.addDropdown((d) =>
				d
					.addOptions({ always: 'Always', desktop: 'Desktop only', never: 'Never' })
					.setValue(this.s.similarPanel)
					.onChange((v) => {
						this.s.similarPanel = v as SimilarPanelSetting;
						this.save();
					}),
			);
		new Setting(el)
			.setName('Key hints in the footer')
			.setDesc('The shortcut line under the results. "Desktop only" hides it on phones and tablets.')
			.addDropdown((d) =>
				d
					.addOptions({ desktop: 'Desktop only', always: 'Always', never: 'Never' })
					.setValue(this.s.keyHints)
					.onChange((v) => {
						this.s.keyHints = v as KeyHintsSetting;
						this.save();
					}),
			);
	}

	private keys(el: HTMLElement): void {
		new Setting(el).setName('Keys').setHeading().setDesc('Like Mod+Shift+Enter (Mod is Cmd on macOS, Ctrl elsewhere). Applies the next time the search opens.');
		const labels = new Map(helpGroups(this.s.keymap).flatMap((g) => g.rows.map((r) => [r.action, r.label])));
		for (const action of Object.keys(DEFAULT_KEYMAP) as (keyof Keymap)[]) {
			const setting = new Setting(el).setName(labels.get(action) ?? action);
			setting.addText((t) => {
				t.setValue(this.s.keymap[action]);
				t.inputEl.addEventListener('blur', () => {
					const spec = t.getValue().trim();
					if (spec === this.s.keymap[action]) return this.markKey(setting, t.inputEl, null);
					const err = validateBinding(this.s.keymap, action, spec, Platform.isMacOS);
					this.markKey(setting, t.inputEl, err); // invalid: the previous binding stays
					if (err) return;
					this.s.keymap[action] = spec;
					this.save();
				});
			});
		}
		new Setting(el).addButton((b) =>
			b.setButtonText('Reset keys').onClick(() => {
				this.s.keymap = { ...DEFAULT_KEYMAP };
				this.save();
				this.legacyDisplay();
			}),
		);
	}

	private markKey(setting: Setting, input: HTMLInputElement, err: string | null): void {
		input.toggleClass('ff10k-invalid', err !== null);
		setting.setDesc(err ? `${err}; keeping the previous binding` : '');
	}

	private debug(el: HTMLElement): void {
		new Setting(el).setName('Debug').setHeading();
		new Setting(el)
			.setName('Show "why ranked" by default')
			.setDesc('The score breakdown under each result (toggle in the search with its key).')
			.addToggle((t) =>
				t.setValue(this.s.debugByDefault).onChange((v) => {
					this.s.debugByDefault = v;
					this.save();
				}),
			);
		new Setting(el)
			.setName('Log engine timings')
			.setDesc('One console line per search.')
			.addToggle((t) =>
				t.setValue(this.s.logTimings).onChange((v) => {
					this.s.logTimings = v;
					this.save();
				}),
			);
		new Setting(el)
			.setName('Clear frecency')
			.setDesc('Forgets which notes you opened and from which queries.')
			.addButton((b) => b.setButtonText('Clear frecency').setWarning().onClick(() => void this.clearFrecency()));
	}
}
