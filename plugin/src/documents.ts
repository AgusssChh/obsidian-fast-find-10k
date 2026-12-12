// Desktop extraction in isolated, reusable local subprocesses, never on the search worker.
import { FileSystemAdapter, Platform, type App, type TFile } from 'obsidian';
import type { ChildProcessWithoutNullStreams } from 'child_process';
import type { FastFindSettings } from './settings';
import { isDocument } from './document-formats';
export { isDocument } from './document-formats';

export function extractionKey(s: FastFindSettings): string {
	return JSON.stringify([2,s.documentBackend,s.documentOcr,s.documentLanguage,s.documentCacheOnly,s.documentPython,s.documentHelper,s.documentMaxMB,s.documentTimeout]);
}

interface Job { path: string; resolve: (text: string) => void; reject: (error: Error) => void; attempts: number; }
interface WorkerSlot { child: ChildProcessWithoutNullStreams; job?: Job; timer?: ReturnType<typeof setTimeout>; buffer: string; stderr: string; bytes: number; }
const OUTPUT_LIMIT = 64 * 1024 * 1024;

export class DocumentExtractor {
	private readonly settings: FastFindSettings;
	private readonly workers = new Set<WorkerSlot>();
	private readonly waiting: Job[] = [];
	private readonly failures = new Map<string, string>();
	private paused = false;
	private disposed = false;
	constructor(private app: App, settings: FastFindSettings) {
		// Extraction settings take effect on reload, avoiding mixed cache versions mid-run.
		this.settings = { ...settings };
	}
	get enabled(): boolean { return Platform.isDesktopApp && this.settings.documentSearch && !!this.settings.documentHelper.trim(); }
	get key(): string { return extractionKey(this.settings); }
	get concurrency(): number { return this.settings.documentConcurrency; }
	get status(): string { return `${[...this.workers].filter(w => w.job).length} extracting, ${this.waiting.length} waiting, ${this.failures.size} failures this session${this.paused ? ' (paused)' : ''}`; }
	get failed(): ReadonlyMap<string, string> { return this.failures; }
	setPaused(value: boolean): void { this.paused = value; this.drain(); }
	clearFailures(): void { this.failures.clear(); }
	read(file: TFile): Promise<string> {
		if (this.disposed || !this.enabled || !isDocument(file.path)) return Promise.reject(new Error('Document extraction is disabled'));
		if (file.stat.size > this.settings.documentMaxMB * 1024 * 1024) return Promise.reject(new Error('File exceeds configured extraction size limit'));
		return new Promise<string>((resolve, reject) => {
			this.waiting.push({ path: file.path, resolve, reject, attempts: 0 });
			this.drain();
		});
	}
	private drain(): void {
		if (this.paused || this.disposed) return;
		while (this.waiting.length) {
			let slot = [...this.workers].find(w => !w.job);
			if (!slot && this.workers.size >= this.concurrency) return;
			if (!slot) {
				try { slot = this.spawnWorker(); }
				catch (e) { const job = this.waiting.shift()!; this.reject(job, new Error(String(e))); continue; }
			}
			const job = this.waiting.shift()!;
			slot.job = job; slot.buffer = ''; slot.bytes = 0; slot.stderr = '';
			const worker = slot;
			slot.timer = setTimeout(() => this.breakWorker(worker, new Error('Document extraction timed out'), true), this.settings.documentTimeout * 1000);
			try { slot.child.stdin.write(JSON.stringify({ file: job.path }) + '\n'); }
			catch (e) { this.breakWorker(slot, new Error(String(e)), false); }
		}
	}
	private spawnWorker(): WorkerSlot {
		const adapter = this.app.vault.adapter;
		if (!(adapter instanceof FileSystemAdapter)) throw new Error('Local filesystem required');
		const { spawn } = require('child_process') as typeof import('child_process');
		const path = require('path') as typeof import('path');
		const root = adapter.getBasePath();
		const cache = path.join(root, this.app.vault.configDir, 'plugins', 'fast-find', 'document-cache.sqlite3');
		const args = [this.settings.documentHelper, '--serve'];
		const child = spawn(this.settings.documentPython || 'python', args, { windowsHide: true, shell: false, stdio: ['pipe','pipe','pipe'], env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' } });
		const slot: WorkerSlot = { child, buffer: '', bytes: 0, stderr: '' };
		this.workers.add(slot);
		child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
		child.stdout.on('data', (chunk: string) => this.output(slot, chunk));
		child.stderr.on('data', (chunk: string) => { slot.stderr = (slot.stderr + chunk).slice(-2000); });
		child.stdin.on('error', e => this.breakWorker(slot, e, false));
		child.on('error', e => this.breakWorker(slot, e, false));
		child.on('close', code => this.breakWorker(slot, new Error(`Extractor exited (${code}): ${slot.stderr}`), false));
		child.stdin.write(JSON.stringify({ config: { root, cache, backend: this.settings.documentBackend, ocr: this.settings.documentOcr, language: this.settings.documentLanguage, cache_only: this.settings.documentCacheOnly, max_mb: this.settings.documentMaxMB, threads: this.settings.documentThreads, timeout_seconds: this.settings.documentTimeout } }) + '\n');
		return slot;
	}
	private output(slot: WorkerSlot, chunk: string): void {
		if (!this.workers.has(slot)) return;
		slot.bytes += Buffer.byteLength(chunk);
		if (slot.bytes > OUTPUT_LIMIT) return this.breakWorker(slot, new Error('Extracted response exceeds 64 MiB'), false);
		slot.buffer += chunk;
		while (true) {
			const newline = slot.buffer.indexOf('\n');
			if (newline < 0) return;
			const line = slot.buffer.slice(0, newline);
			slot.buffer = slot.buffer.slice(newline + 1);
			const job = slot.job;
			if (!job) return this.breakWorker(slot, new Error('Unexpected extraction protocol response'), false);
			let result: { text?: unknown; error?: unknown; progress?: unknown };
			try { result = JSON.parse(line); if (!result || typeof result !== 'object') throw new Error('Invalid response'); }
			catch (e) { return this.breakWorker(slot, new Error(String(e)), false); }
			if (result.progress === true) {
				clearTimeout(slot.timer);
				slot.timer = setTimeout(() => this.breakWorker(slot, new Error('Document extraction timed out'), true), this.settings.documentTimeout * 1000);
				continue;
			}
			clearTimeout(slot.timer); slot.job = undefined; slot.buffer = ''; slot.bytes = 0;
			if (typeof result.text === 'string') { this.failures.delete(job.path); job.resolve(result.text); }
			else this.reject(job, new Error(typeof result.error === 'string' ? result.error : 'Invalid extraction response'));
			this.drain();
			return;
		}
	}
	private reject(job: Job, error: Error): void { this.failures.set(job.path, error.message); job.reject(error); }
	private breakWorker(slot: WorkerSlot, error: Error, retry: boolean): void {
		if (!this.workers.delete(slot)) return;
		clearTimeout(slot.timer);
		try { slot.child.kill(); } catch { /* already exited */ }
		const job = slot.job; slot.job = undefined;
		if (job) {
			if (!this.disposed && retry && job.attempts < 1) { job.attempts++; this.waiting.push(job); }
			else this.reject(job, error);
		}
		this.drain();
	}
	cancelPending(): void {
		const wasPaused = this.paused;
		this.paused = true;
		for (const job of this.waiting.splice(0)) job.reject(new Error('Extraction cancelled'));
		for (const slot of this.workers) this.breakWorker(slot, new Error('Extraction cancelled'), false);
		this.paused = wasPaused;
	}
	dispose(): void {
		this.disposed = true;
		this.cancelPending();
	}
}
