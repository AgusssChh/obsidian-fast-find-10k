// File-format classification shared by indexing filters, result indicators and settings.
// Keep the kind order/names in step with `FileKind` in crates/ff10k-core/src/query.rs.

export type FormatKind = 'note' | 'base' | 'canvas' | 'drawing' | 'pdf' | 'image' | 'office' | 'other';

export const FORMAT_KINDS: readonly FormatKind[] = ['note', 'base', 'canvas', 'drawing', 'pdf', 'image', 'office', 'other'];

export const FORMAT_LABELS: Record<FormatKind, string> = {
	note: 'Note',
	base: 'Base',
	canvas: 'Canvas',
	drawing: 'Drawing',
	pdf: 'PDF',
	image: 'Image',
	office: 'Office',
	other: 'Other',
};

/** Compact visual indicators shown next to non-note result titles. */
export const FORMAT_ICONS: Record<FormatKind, string> = {
	note: '📝',
	base: '🗂',
	canvas: '🎨',
	drawing: '✏️',
	pdf: '📄',
	image: '🖼',
	office: '📊',
	other: '📎',
};

export const DOCUMENT_EXTENSIONS = new Set(['pdf','jpg','jpeg','png','webp','tif','tiff','bmp','gif','docx','pptx','xlsx','epub','html','htm','txt','csv','tsv']);

/** The format family of a vault path (case-insensitive, like `FileKind::of_path`). */
export function formatKind(path: string): FormatKind {
	const p = path.toLowerCase();
	if (p.endsWith('.base')) return 'base';
	if (p.endsWith('.canvas')) return 'canvas';
	if (p.endsWith('.excalidraw') || p.endsWith('.excalidraw.md')) return 'drawing';
	if (p.endsWith('.pdf')) return 'pdf';
	if (/\.(jpe?g|png|webp|tiff?|bmp|gif)$/.test(p)) return 'image';
	if (/\.(docx|pptx|xlsx)$/.test(p)) return 'office';
	if (/\.(epub|html?|txt|csv|tsv)$/.test(p)) return 'other';
	return 'note';
}

export function isDocument(path: string): boolean {
	const name = path.split('/').pop() ?? '';
	const i = name.lastIndexOf('.');
	return i > 0 && DOCUMENT_EXTENSIONS.has(name.slice(i+1).toLowerCase());
}
