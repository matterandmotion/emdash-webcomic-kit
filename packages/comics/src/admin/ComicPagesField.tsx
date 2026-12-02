import { Button, Input, InputArea, Text } from "@cloudflare/kumo";
import { uploadMedia } from "@emdash-cms/admin";
import { type ChangeEvent, type DragEvent, useRef, useState } from "react";
import { tryFingerprint } from "./fingerprint.js";
import { previewUrl, readPages, toImageValue, type UploadedMedia } from "./media.js";
import { splitTallImage } from "./slice.js";
import type { FieldWidgetProps, PageItem } from "./types.js";

const byName = (a: File, b: File) => a.name.localeCompare(b.name, undefined, { numeric: true });

const styles = {
	root: { display: "grid", gap: "0.75rem" },
	page: {
		display: "grid",
		gridTemplateColumns: "6rem 1fr auto",
		gap: "0.75rem",
		alignItems: "start",
		padding: "0.75rem",
		border: "1px solid color-mix(in srgb, currentColor 15%, transparent)",
		borderRadius: "0.5rem",
	},
	thumb: { width: "6rem", height: "auto", borderRadius: "0.25rem", display: "block" },
	fields: { display: "grid", gap: "0.5rem" },
	actions: { display: "grid", gap: "0.25rem" },
	drop: {
		display: "flex",
		flexWrap: "wrap" as const,
		gap: "0.75rem",
		alignItems: "center",
		padding: "1rem",
		border: "2px dashed color-mix(in srgb, currentColor 25%, transparent)",
		borderRadius: "0.5rem",
	},
};

/**
 * The editor for a comic's `pages` repeater: add many images at once (drop or
 * pick), tall strips split into segments of at most 4000 px, reorder, remove,
 * and edit each page's alt text, hover text and transcript.
 */
export function ComicPagesField({ value, onChange, label, id }: FieldWidgetProps) {
	const pages = readPages(value);
	const latest = useRef(pages);
	latest.current = pages;
	const fileInput = useRef<HTMLInputElement>(null);
	const [status, setStatus] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [dragging, setDragging] = useState(false);

	const save = (next: PageItem[]) => onChange(next);
	const patch = (index: number, change: Partial<PageItem>) =>
		save(latest.current.map((page, i) => (i === index ? { ...page, ...change } : page)));
	const move = (index: number, step: -1 | 1) => {
		const next = [...latest.current];
		const target = index + step;
		if (target < 0 || target >= next.length) return;
		[next[index], next[target]] = [next[target] as PageItem, next[index] as PageItem];
		save(next);
	};
	const remove = (index: number) => save(latest.current.filter((_, i) => i !== index));

	async function addFiles(list: FileList | File[]) {
		const files = [...list].filter((file) => file.type.startsWith("image/")).sort(byName);
		if (files.length === 0) return;
		setError(null);
		let uploaded = 0;
		try {
			for (const file of files) {
				setStatus(`Preparing ${file.name}…`);
				const sourceHash = await tryFingerprint(file);
				const parts = await splitTallImage(file);
				for (const part of parts) {
					uploaded++;
					setStatus(`Uploading ${part.name} (${uploaded})…`);
					const item: UploadedMedia = await uploadMedia(part);
					// Save after every upload, so a failure later keeps what's done.
					const page: PageItem = {
						image: toImageValue(item),
						alt: "",
						transcript: "",
						hovertext: "",
					};
					if (sourceHash) page.sourceHash = sourceHash;
					save([...latest.current, page]);
				}
			}
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setStatus(null);
		}
	}

	const onPick = (event: ChangeEvent<HTMLInputElement>) => {
		if (event.target.files) void addFiles(event.target.files);
		event.target.value = "";
	};
	const onDrop = (event: DragEvent<HTMLDivElement>) => {
		event.preventDefault();
		setDragging(false);
		void addFiles(event.dataTransfer.files);
	};

	return (
		<div style={styles.root}>
			<label htmlFor={id}>
				<Text variant="heading3" as="span">
					{label}
				</Text>
			</label>
			{pages.length === 0 && <Text variant="secondary">No pages yet.</Text>}
			{pages.map((page, index) => (
				<div key={page.image?.id ?? `page-${index}`} style={styles.page}>
					<div>
						{page.image ? <img src={previewUrl(page.image)} alt="" style={styles.thumb} /> : null}
						<Text variant="secondary" size="xs">
							Page {index + 1}
							{page.image?.height ? ` · ${page.image.width}×${page.image.height}` : ""}
						</Text>
					</div>
					<div style={styles.fields}>
						<Input
							label="Alt text"
							size="sm"
							value={page.alt}
							placeholder="What a reader who can't see the page needs to know"
							onChange={(event) => patch(index, { alt: event.target.value })}
						/>
						<Input
							label="Hover text"
							size="sm"
							value={page.hovertext}
							onChange={(event) => patch(index, { hovertext: event.target.value })}
						/>
						<InputArea
							label="Transcript"
							size="sm"
							autoResize
							minRows={2}
							value={page.transcript}
							onChange={(event) => patch(index, { transcript: event.target.value })}
						/>
					</div>
					<div style={styles.actions}>
						<Button
							size="sm"
							variant="ghost"
							onClick={() => move(index, -1)}
							disabled={index === 0}
						>
							Up
						</Button>
						<Button
							size="sm"
							variant="ghost"
							onClick={() => move(index, 1)}
							disabled={index === pages.length - 1}
						>
							Down
						</Button>
						<Button size="sm" variant="secondary-destructive" onClick={() => remove(index)}>
							Remove
						</Button>
					</div>
				</div>
			))}
			{/* biome-ignore lint/a11y/noStaticElementInteractions: a drop target for mouse users; the "Add pages" button inside is the keyboard and screen-reader way in */}
			<div
				style={{ ...styles.drop, ...(dragging ? { borderStyle: "solid" } : {}) }}
				onDragOver={(event) => {
					event.preventDefault();
					setDragging(true);
				}}
				onDragLeave={() => setDragging(false)}
				onDrop={onDrop}
			>
				<Button
					variant="secondary"
					onClick={() => fileInput.current?.click()}
					disabled={status !== null}
				>
					Add pages
				</Button>
				<input
					ref={fileInput}
					id={id}
					type="file"
					accept="image/*"
					multiple
					hidden
					onChange={onPick}
				/>
				<Text variant="secondary" size="sm">
					or drop images here. Files are added in name order; images taller than 4000 px are split
					into segments.
				</Text>
			</div>
			{status && <Text variant="secondary">{status}</Text>}
			{error && <Text variant="error">{error}</Text>}
		</div>
	);
}
