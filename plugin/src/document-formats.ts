export const DOCUMENT_EXTENSIONS = new Set(['pdf','jpg','jpeg','png','webp','tif','tiff','bmp','gif','docx','pptx','xlsx','epub','html','htm','txt','csv','tsv']);
export function isDocument(path: string): boolean { const name = path.split('/').pop() ?? ''; const i = name.lastIndexOf('.'); return i > 0 && DOCUMENT_EXTENSIONS.has(name.slice(i+1).toLowerCase()); }
