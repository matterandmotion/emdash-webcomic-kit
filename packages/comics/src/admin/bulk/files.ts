/** Collecting image files from pickers and drops, including whole folders. */
import { tryFingerprint } from "../fingerprint.js";
import type { SourceFile } from "./plan.js";

export interface UploadFile extends SourceFile {
	file: File;
	/** Path inside a picked or dropped folder, else the file name. */
	path: string;
}

const IMAGE_NAME = /\.(png|jpe?g|gif|webp|avif)$/i;

export function isImage(file: File): boolean {
	return file.type.startsWith("image/") || IMAGE_NAME.test(file.name);
}

function toUploadFile(file: File, path?: string): UploadFile {
	return { file, name: file.name, path: path || file.webkitRelativePath || file.name };
}

export function fromFileList(list: FileList | File[]): UploadFile[] {
	return [...list].filter(isImage).map((file) => toUploadFile(file));
}

function readFile(entry: FileSystemFileEntry): Promise<File> {
	return new Promise((resolve, reject) => entry.file(resolve, reject));
}

function readBatch(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
	return new Promise((resolve, reject) => reader.readEntries(resolve, reject));
}

async function walk(entry: FileSystemEntry, out: UploadFile[]): Promise<void> {
	if (entry.isFile) {
		const file = await readFile(entry as FileSystemFileEntry);
		if (isImage(file)) out.push(toUploadFile(file, entry.fullPath.replace(/^\//, "")));
		return;
	}
	if (entry.isDirectory) {
		const reader = (entry as FileSystemDirectoryEntry).createReader();
		// readEntries returns a directory's entries in batches until it's empty.
		for (let batch = await readBatch(reader); batch.length > 0; batch = await readBatch(reader)) {
			for (const child of batch) await walk(child, out);
		}
	}
}

/**
 * The images in a drop, walking into dropped folders. Call it from the drop
 * handler itself: the browser clears the drop's items once the handler ends,
 * so the entries are taken before the first `await`.
 */
export function filesFromDrop(transfer: DataTransfer): Promise<UploadFile[]> {
	const entries = [...transfer.items]
		.map((item) => (item.kind === "file" ? item.webkitGetAsEntry() : null))
		.filter((entry): entry is FileSystemEntry => entry !== null);
	if (entries.length === 0) return Promise.resolve(fromFileList(transfer.files));
	return (async () => {
		const out: UploadFile[] = [];
		for (const entry of entries) await walk(entry, out);
		return out;
	})();
}

/** Adds each file's fingerprint, reading the files one at a time. */
export async function fingerprintFiles(
	files: UploadFile[],
	onProgress?: (done: number) => void,
): Promise<UploadFile[]> {
	const out: UploadFile[] = [];
	for (const item of files) {
		out.push({ ...item, hash: await tryFingerprint(item.file) });
		onProgress?.(out.length);
	}
	return out;
}
