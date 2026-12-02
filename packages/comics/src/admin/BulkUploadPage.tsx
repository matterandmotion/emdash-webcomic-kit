import { Banner, Button, Checkbox, Input, Select, Text } from "@cloudflare/kumo";
import { fetchManifest } from "@emdash-cms/admin";
import { type DragEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BATCH_RETENTION_DAYS, type BatchInput } from "../batches.js";
import {
	createComic,
	deleteComicForGood,
	type ExistingIndex,
	fetchBatches,
	listAll,
	loadExisting,
	publishComic,
	recordBatch,
	scheduleComic,
	trashComic,
	uploadPages,
} from "./bulk/api.js";
import { type ComicCollection, findComicCollections, type ManifestLike } from "./bulk/config.js";
import { filesFromDrop, fingerprintFiles, fromFileList, type UploadFile } from "./bulk/files.js";
import { type Batch, batchStatus } from "./bulk/history.js";
import {
	type Cadence,
	formatLocalDateTime,
	type GroupMode,
	groupFiles,
	isDue,
	nextNumber,
	type PlannedRow,
	type Publishing,
	parseLocalDateTime,
	planRows,
	type RowOverride,
	utcToZonedTime,
} from "./bulk/plan.js";

interface Option {
	value: string;
	label: string;
}

interface ChapterOption extends Option {
	series?: string | undefined;
}

type BatchAction = "trash" | "delete";

type RowResult = { state: "done"; id: string } | { state: "failed"; message: string };

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const styles = {
	page: { display: "grid", gap: "1.5rem", maxWidth: "72rem" },
	section: {
		display: "grid",
		gap: "0.75rem",
		padding: "1rem",
		border: "1px solid color-mix(in srgb, currentColor 15%, transparent)",
		borderRadius: "0.5rem",
	},
	row: { display: "flex", flexWrap: "wrap" as const, gap: "0.75rem", alignItems: "end" },
	field: { minWidth: "14rem", flex: "1 1 14rem" },
	drop: {
		display: "flex",
		flexWrap: "wrap" as const,
		gap: "0.75rem",
		alignItems: "center",
		padding: "1rem",
		border: "2px dashed color-mix(in srgb, currentColor 25%, transparent)",
		borderRadius: "0.5rem",
	},
	tableWrap: { overflowX: "auto" as const },
	table: { width: "100%", borderCollapse: "collapse" as const, fontSize: "0.875rem" },
	cell: {
		padding: "0.5rem",
		borderTop: "1px solid color-mix(in srgb, currentColor 12%, transparent)",
		verticalAlign: "top" as const,
		textAlign: "start" as const,
	},
	thumb: {
		width: "3.5rem",
		height: "3.5rem",
		objectFit: "cover" as const,
		borderRadius: "0.25rem",
	},
	muted: { opacity: 0.55 },
};

const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

function titleOf(data: Record<string, unknown>, field: string, fallback: string): string {
	const value = data[field];
	return typeof value === "string" && value ? value : fallback;
}

/** Tomorrow at 09:00 in the site's timezone, for the schedule's first date. */
function defaultStart(timeZone?: string): string {
	const now = utcToZonedTime(new Date(), timeZone);
	const tomorrow = new Date(Date.UTC(now.year, now.month - 1, now.day + 1));
	return formatLocalDateTime({
		year: tomorrow.getUTCFullYear(),
		month: tomorrow.getUTCMonth() + 1,
		day: tomorrow.getUTCDate(),
		hour: 9,
		minute: 0,
	});
}

/** Object URLs for thumbnails, released when their files go away. */
function useThumbnails(files: UploadFile[]) {
	const urls = useRef(new Map<File, string>());
	useEffect(() => {
		const kept = new Set(files.map((item) => item.file));
		for (const [file, url] of urls.current) {
			if (kept.has(file)) continue;
			URL.revokeObjectURL(url);
			urls.current.delete(file);
		}
	}, [files]);
	useEffect(() => {
		const current = urls.current;
		return () => {
			for (const url of current.values()) URL.revokeObjectURL(url);
			current.clear();
		};
	}, []);
	return (file: File) => {
		let url = urls.current.get(file);
		if (!url) {
			url = URL.createObjectURL(file);
			urls.current.set(file, url);
		}
		return url;
	};
}

function Picker({
	label,
	value,
	options,
	onChange,
	placeholder,
}: {
	label: string;
	value: string;
	options: Option[];
	onChange: (value: string) => void;
	placeholder?: string;
}) {
	return (
		<Select
			label={label}
			hideLabel={false}
			value={value || null}
			{...(placeholder !== undefined ? { placeholder } : {})}
			renderValue={(selected: unknown) =>
				options.find((option) => option.value === selected)?.label ?? placeholder ?? "None"
			}
			onValueChange={(next) => onChange(typeof next === "string" ? next : "")}
		>
			{placeholder !== undefined && <Select.Option value="">{placeholder}</Select.Option>}
			{options.map((option) => (
				<Select.Option key={option.value} value={option.value}>
					{option.label}
				</Select.Option>
			))}
		</Select>
	);
}

/**
 * The admin page that turns many images into many comics: group the files,
 * pick a series and chapter, review titles, slugs, numbers and dates, then
 * create them as drafts, publish them, or schedule them on a cadence.
 */
export function BulkUploadPage() {
	const [timeZone, setTimeZone] = useState<string | undefined>();
	const [configs, setConfigs] = useState<ComicCollection[] | null>(null);
	const [collection, setCollection] = useState("");
	const [loadError, setLoadError] = useState<string | null>(null);
	const config = configs?.find((item) => item.collection === collection) ?? configs?.[0];

	const [seriesOptions, setSeriesOptions] = useState<Option[]>([]);
	const [chapterOptions, setChapterOptions] = useState<ChapterOption[]>([]);
	const [existing, setExisting] = useState<ExistingIndex | null>(null);

	const [files, setFiles] = useState<UploadFile[]>([]);
	const [reading, setReading] = useState<{ done: number; total: number } | null>(null);
	const [mode, setMode] = useState<GroupMode>("each");
	const [dragging, setDragging] = useState(false);
	const fileInput = useRef<HTMLInputElement>(null);
	const folderInput = useRef<HTMLInputElement>(null);
	const thumbnail = useThumbnails(files);

	const [series, setSeries] = useState("");
	const [chapter, setChapter] = useState("");
	const [titleMode, setTitleMode] = useState<"filename" | "series-number">("filename");
	const [firstNumber, setFirstNumber] = useState("");

	const [publishMode, setPublishMode] = useState<"draft" | "publish" | "schedule">("draft");
	const [start, setStart] = useState("");
	const [cadenceKind, setCadenceKind] = useState<"days" | "weekdays">("days");
	const [every, setEvery] = useState("1");
	const [weekdays, setWeekdays] = useState<number[]>([1, 3, 5]);

	const [overrides, setOverrides] = useState<Map<string, RowOverride>>(new Map());
	const [results, setResults] = useState<Map<string, RowResult>>(new Map());
	const [running, setRunning] = useState(false);
	const [progress, setProgress] = useState<{ done: number; total: number; text: string } | null>(
		null,
	);
	const stopRequested = useRef(false);

	const [history, setHistory] = useState<Batch[]>([]);
	const [confirm, setConfirm] = useState<{ batch: string; action: BatchAction } | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	const [batchError, setBatchError] = useState<string | null>(null);

	// The manifest says which collections use the comic widgets.
	useEffect(() => {
		let active = true;
		fetchManifest()
			.then((manifest) => {
				if (!active) return;
				const found = findComicCollections(manifest as unknown as ManifestLike);
				setTimeZone(manifest.timezone);
				setStart(defaultStart(manifest.timezone));
				setConfigs(found);
				setCollection(found[0]?.collection ?? "");
			})
			.catch((cause: unknown) => active && setLoadError(message(cause)));
		return () => {
			active = false;
		};
	}, []);

	const reloadExisting = useCallback(async () => {
		if (!config) return;
		setExisting(await loadExisting(config));
	}, [config]);

	// Recent uploads are a convenience: if they can't load, the page still works.
	const reloadHistory = useCallback(async () => {
		if (!config) return;
		try {
			setHistory(await fetchBatches(config.collection));
		} catch (cause) {
			setBatchError(`Couldn't load recent uploads: ${message(cause)}`);
		}
	}, [config]);

	// Series, chapters and existing comics for the chosen collection.
	useEffect(() => {
		if (!config) return;
		let active = true;
		setExisting(null);
		setHistory([]);
		void reloadHistory();
		const seriesCollection = config.seriesCollection;
		const chaptersCollection = config.chaptersCollection;
		Promise.all([
			loadExisting(config),
			seriesCollection ? listAll(seriesCollection) : Promise.resolve([]),
			chaptersCollection ? listAll(chaptersCollection) : Promise.resolve([]),
		])
			.then(([entries, seriesEntries, chapterEntries]) => {
				if (!active) return;
				setExisting(entries);
				setSeriesOptions(
					seriesEntries.map((entry) => ({
						value: entry.slug,
						label: titleOf(entry.data, "title", entry.slug),
					})),
				);
				setChapterOptions(
					chapterEntries
						.map((entry) => ({
							value: entry.slug,
							label: titleOf(entry.data, "title", entry.slug),
							series: typeof entry.data.series === "string" ? entry.data.series : undefined,
							number: typeof entry.data.number === "number" ? entry.data.number : 0,
						}))
						.sort((a, b) => a.number - b.number),
				);
			})
			.catch((cause: unknown) => active && setLoadError(message(cause)));
		return () => {
			active = false;
		};
	}, [config, reloadHistory]);

	const groups = useMemo(() => groupFiles(files, mode), [files, mode]);
	const seriesTitle = seriesOptions.find((option) => option.value === series)?.label;
	const chaptersForSeries = chapterOptions.filter(
		(option) => !series || !option.series || option.series === series,
	);

	const autoNumber = useMemo(() => {
		if (!existing) return 1;
		const used: number[] = [];
		for (const entry of existing.entries.values()) {
			const sameSeries = !config?.seriesField || entry.series === series;
			if (entry.number !== undefined && sameSeries && !entry.trashed) {
				used.push(entry.number);
			}
		}
		return nextNumber(used);
	}, [existing, series, config]);
	const typedNumber = Number.parseInt(firstNumber, 10);
	const startNumber = config?.numberField
		? Number.isFinite(typedNumber) && typedNumber > 0
			? typedNumber
			: autoNumber
		: null;

	const startTime = parseLocalDateTime(start);
	const publishing = useMemo((): Publishing => {
		const time = parseLocalDateTime(start);
		if (publishMode === "publish") return { mode: "publish" };
		if (publishMode !== "schedule" || !time) return { mode: "draft" };
		const cadence: Cadence =
			cadenceKind === "days"
				? { kind: "days", every: Math.max(1, Number.parseInt(every, 10) || 1) }
				: { kind: "weekdays", days: weekdays };
		return { mode: "schedule", start: time, cadence, timeZone };
	}, [publishMode, start, cadenceKind, every, weekdays, timeZone]);

	const rows: PlannedRow<UploadFile>[] = useMemo(
		() =>
			existing
				? planRows(
						groups,
						{
							series: config?.seriesField ? series : undefined,
							seriesTitle,
							titleMode,
							startNumber,
							existing: existing.entries,
							fingerprints: existing.fingerprints,
							publishing,
						},
						overrides,
					)
				: [],
		[existing, groups, config, series, seriesTitle, titleMode, startNumber, overrides, publishing],
	);
	const toCreate = rows.filter((row) => row.state === "new");
	const missingSeries = Boolean(config?.seriesField) && !series;
	const badSchedule =
		publishMode === "schedule" &&
		(!startTime || (cadenceKind === "weekdays" && weekdays.length === 0));

	const formatDate = (date: Date) =>
		new Intl.DateTimeFormat(undefined, {
			dateStyle: "medium",
			timeStyle: "short",
			...(timeZone ? { timeZone } : {}),
		}).format(date);

	/** Reads the files' fingerprints, so the review can spot images already in a comic. */
	async function addFiles(added: UploadFile[]) {
		if (added.length === 0) return;
		setResults(new Map());
		const total = added.length;
		setReading({ done: 0, total });
		try {
			const read = await fingerprintFiles(added, (done) => setReading({ done, total }));
			setFiles((current) => {
				const seen = new Set(current.map((item) => item.path));
				return [...current, ...read.filter((item) => !seen.has(item.path))];
			});
		} finally {
			setReading(null);
		}
	}

	function override(key: string, change: RowOverride) {
		setOverrides((current) => {
			const next = new Map(current);
			next.set(key, { ...current.get(key), ...change });
			return next;
		});
	}

	function startOver() {
		setFiles([]);
		setOverrides(new Map());
		setResults(new Map());
	}

	async function run() {
		if (!config || toCreate.length === 0) return;
		const batch: BatchInput = {
			id: crypto.randomUUID(),
			collection: config.collection,
			...(config.seriesField && series ? { series } : {}),
			entries: [],
		};
		// Each save sends the whole list, so one that fails is made good by the next.
		let recordError: string | null = null;
		const record = async (id: string, title: string) => {
			batch.entries.push({ id, title });
			try {
				await recordBatch(batch);
				recordError = null;
			} catch (cause) {
				recordError = message(cause);
			}
		};
		const setResult = (key: string, result: RowResult) =>
			setResults((current) => new Map(current).set(key, result));

		stopRequested.current = false;
		setRunning(true);
		setResults(new Map());
		setBatchError(null);
		const total = toCreate.length;
		for (const [index, row] of toCreate.entries()) {
			if (stopRequested.current) break;
			const step = (text: string) =>
				setProgress({ done: index, total, text: `${row.title}: ${text}` });
			let createdId: string | null = null;
			try {
				const pages = await uploadPages(row.files, step);
				step("Creating");
				createdId = await createComic(config, {
					slug: row.slug,
					title: row.title,
					series: config.seriesField ? series : undefined,
					chapter: chapter || undefined,
					number: row.number,
					pages,
				});
				await record(createdId, row.title);
				if (publishMode === "publish") {
					step("Publishing");
					await publishComic(config.collection, createdId);
				} else if (row.releaseAt) {
					if (isDue(row.releaseAt)) {
						step("Publishing (backdated)");
						await publishComic(config.collection, createdId, row.releaseAt);
					} else {
						step("Scheduling");
						await scheduleComic(config.collection, createdId, row.releaseAt);
					}
				}
				setResult(row.key, { state: "done", id: createdId });
			} catch (cause) {
				setResult(row.key, {
					state: "failed",
					message: createdId ? `Created as a draft, but: ${message(cause)}` : message(cause),
				});
			}
		}
		setProgress(null);
		setRunning(false);
		if (recordError) {
			setBatchError(
				`This upload isn't in Recent uploads, so it can't be undone from here: ${recordError}`,
			);
		}
		// Created comics now show as existing, and the next number moves on.
		try {
			await Promise.all([reloadExisting(), reloadHistory()]);
		} catch (cause) {
			setLoadError(message(cause));
		}
	}

	/**
	 * Undo moves a batch's live comics to the trash. Deleting for good (once
	 * none is live) frees their slugs, so the same files can be uploaded again.
	 */
	async function batchAction(batch: Batch, action: BatchAction) {
		if (!existing) return;
		setConfirm(null);
		setBusy(batch.id);
		setBatchError(null);
		const { live, trashed } = batchStatus(batch, existing.states);
		try {
			for (const entry of action === "trash" ? live : trashed) {
				if (action === "trash") await trashComic(batch.collection, entry.id);
				else await deleteComicForGood(batch.collection, entry.id);
			}
			setResults(new Map());
			await reloadExisting();
		} catch (cause) {
			setBatchError(message(cause));
		} finally {
			setBusy(null);
		}
	}

	const onDrop = (event: DragEvent<HTMLDivElement>) => {
		event.preventDefault();
		setDragging(false);
		filesFromDrop(event.dataTransfer)
			.then((list) => addFiles(list))
			.catch((cause: unknown) => setLoadError(message(cause)));
	};

	if (loadError) {
		return (
			<div style={styles.page}>
				<Text variant="heading1" as="h1">
					Bulk upload
				</Text>
				<Banner variant="error" title="Something went wrong" description={loadError} />
			</div>
		);
	}
	if (configs === null) {
		return (
			<div style={styles.page}>
				<Text variant="heading1" as="h1">
					Bulk upload
				</Text>
				<Text variant="secondary">Loading…</Text>
			</div>
		);
	}
	if (!config) {
		return (
			<div style={styles.page}>
				<Text variant="heading1" as="h1">
					Bulk upload
				</Text>
				<Banner
					variant="alert"
					title="No comic collection found"
					description='Bulk upload needs a collection whose pages field uses the "mm-comics:comic-pages" widget.'
				/>
			</div>
		);
	}

	// Batches whose comics are all deleted for good have nothing left to act on.
	const recent = existing
		? history
				.map((batch) => ({ batch, ...batchStatus(batch, existing.states) }))
				.filter(({ live, trashed }) => live.length + trashed.length > 0)
		: [];

	const groupedBy = {
		each: "One comic per image",
		name: "Group pages by file name",
		folder: "One comic per folder",
	};

	return (
		<div style={styles.page}>
			<div>
				<Text variant="heading1" as="h1">
					Bulk upload
				</Text>
				<Text variant="secondary">
					Turn many images into many {config.label.toLowerCase()} at once. Review everything below
					before anything is created.
				</Text>
			</div>

			{configs.length > 1 && (
				<div style={styles.field}>
					<Picker
						label="Collection"
						value={config.collection}
						options={configs.map((item) => ({ value: item.collection, label: item.label }))}
						onChange={setCollection}
					/>
				</div>
			)}

			<section style={styles.section}>
				<Text variant="heading3" as="h2">
					1. Images
				</Text>
				{/* biome-ignore lint/a11y/noStaticElementInteractions: a drop target for mouse users; the buttons inside are the keyboard and screen-reader way in */}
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
						disabled={running || reading !== null}
					>
						Choose images
					</Button>
					<Button
						variant="secondary"
						onClick={() => folderInput.current?.click()}
						disabled={running || reading !== null}
					>
						Choose a folder
					</Button>
					<input
						ref={fileInput}
						type="file"
						accept="image/*"
						multiple
						hidden
						onChange={(event) => {
							if (event.target.files) void addFiles(fromFileList(event.target.files));
							event.target.value = "";
						}}
					/>
					<input
						ref={(element) => {
							folderInput.current = element;
							element?.setAttribute("webkitdirectory", "");
						}}
						type="file"
						multiple
						hidden
						onChange={(event) => {
							if (event.target.files) void addFiles(fromFileList(event.target.files));
							event.target.value = "";
						}}
					/>
					<Text variant="secondary" size="sm">
						or drop images or folders here. Images taller than 4000 px are split into segments when
						they're uploaded.
					</Text>
				</div>
				<div style={styles.row}>
					<div style={styles.field}>
						<Picker
							label="Comics from"
							value={mode}
							options={Object.entries(groupedBy).map(([value, label]) => ({ value, label }))}
							onChange={(value) => {
								setMode(value as GroupMode);
								setOverrides(new Map());
							}}
						/>
					</div>
					{files.length > 0 && (
						<Button variant="ghost" onClick={startOver} disabled={running}>
							Clear {files.length} {files.length === 1 ? "image" : "images"}
						</Button>
					)}
				</div>
				<Text variant="secondary" size="sm">
					{mode === "each" && "Each image becomes a single-page comic."}
					{mode === "name" &&
						"Images that differ only by a trailing page number become one comic: ep01-1.png and ep01-2.png make “ep01”."}
					{mode === "folder" &&
						"Each folder becomes one comic, with its images as pages in name order."}
				</Text>
			</section>

			<section style={styles.section}>
				<Text variant="heading3" as="h2">
					2. Details
				</Text>
				<div style={styles.row}>
					{config.seriesField && (
						<div style={styles.field}>
							<Picker
								label="Series"
								value={series}
								options={seriesOptions}
								placeholder="Choose a series"
								onChange={(value) => {
									setSeries(value);
									setChapter("");
									setFirstNumber("");
								}}
							/>
						</div>
					)}
					{config.chapterField && (
						<div style={styles.field}>
							<Picker
								label="Chapter"
								value={chapter}
								options={chaptersForSeries}
								placeholder="No chapter"
								onChange={setChapter}
							/>
						</div>
					)}
				</div>
				<div style={styles.row}>
					<div style={styles.field}>
						<Picker
							label="Titles"
							value={titleMode}
							options={[
								{ value: "filename", label: "From file names" },
								{ value: "series-number", label: "Series title and number" },
							]}
							onChange={(value) => {
								setTitleMode(value as "filename" | "series-number");
								setOverrides(new Map());
							}}
						/>
					</div>
					{config.numberField && (
						<div style={styles.field}>
							<Input
								label="First number"
								type="number"
								min={1}
								value={firstNumber}
								placeholder={String(autoNumber)}
								description={`Leave empty to continue the series at ${autoNumber}.`}
								onChange={(event) => setFirstNumber(event.target.value)}
							/>
						</div>
					)}
				</div>
			</section>

			<section style={styles.section}>
				<Text variant="heading3" as="h2">
					3. Publishing
				</Text>
				<div style={styles.row}>
					<div style={styles.field}>
						<Picker
							label="When"
							value={publishMode}
							options={[
								{ value: "draft", label: "Save as drafts" },
								{ value: "publish", label: "Publish now" },
								{ value: "schedule", label: "Release on a schedule" },
							]}
							onChange={(value) => setPublishMode(value as "draft" | "publish" | "schedule")}
						/>
					</div>
					{publishMode === "schedule" && (
						<div style={styles.field}>
							<Input
								label="First release"
								type="datetime-local"
								value={start}
								description={timeZone ? `In the site's timezone, ${timeZone}.` : undefined}
								onChange={(event) => setStart(event.target.value)}
							/>
						</div>
					)}
				</div>
				{publishMode === "schedule" && (
					<>
						<div style={styles.row}>
							<div style={styles.field}>
								<Picker
									label="Then"
									value={cadenceKind}
									options={[
										{ value: "days", label: "Every few days" },
										{ value: "weekdays", label: "On set weekdays" },
									]}
									onChange={(value) => setCadenceKind(value as "days" | "weekdays")}
								/>
							</div>
							{cadenceKind === "days" && (
								<div style={styles.field}>
									<Input
										label="Days between releases"
										type="number"
										min={1}
										value={every}
										onChange={(event) => setEvery(event.target.value)}
									/>
								</div>
							)}
						</div>
						{cadenceKind === "weekdays" && (
							<div style={styles.row}>
								{WEEKDAYS.map((name, day) => (
									<Checkbox
										key={name}
										label={name}
										checked={weekdays.includes(day)}
										onCheckedChange={(checked) =>
											setWeekdays((current) =>
												checked ? [...current, day].sort() : current.filter((item) => item !== day),
											)
										}
									/>
								))}
							</div>
						)}
						<Text variant="secondary" size="sm">
							Dates in the past are published straight away with that date (backdated); future ones
							are scheduled.
						</Text>
					</>
				)}
			</section>

			<section style={styles.section}>
				<Text variant="heading3" as="h2">
					4. Review
				</Text>
				{existing === null ? (
					<Text variant="secondary">Checking existing {config.label.toLowerCase()}…</Text>
				) : reading ? (
					<Text variant="secondary">
						Reading images: {reading.done} of {reading.total}…
					</Text>
				) : rows.length === 0 ? (
					<Text variant="secondary">Add images to see what will be created.</Text>
				) : (
					<div style={styles.tableWrap}>
						<table style={styles.table}>
							<thead>
								<tr>
									<th style={styles.cell}>Create</th>
									<th style={styles.cell}>Pages</th>
									<th style={styles.cell}>Title</th>
									<th style={styles.cell}>Slug</th>
									{config.numberField && <th style={styles.cell}>No.</th>}
									{publishMode === "schedule" && <th style={styles.cell}>Release</th>}
									<th style={styles.cell}>Status</th>
								</tr>
							</thead>
							<tbody>
								{rows.map((row, index) => {
									const result = results.get(row.key);
									const first = row.files[0];
									const inactive = row.state !== "new" && !result;
									return (
										<tr key={row.key} style={inactive ? styles.muted : undefined}>
											<td style={styles.cell}>
												<Checkbox
													label={String(index + 1)}
													checked={row.state !== "skipped"}
													disabled={running}
													onCheckedChange={(checked) => override(row.key, { skip: !checked })}
												/>
											</td>
											<td style={styles.cell}>
												{first && <img src={thumbnail(first.file)} alt="" style={styles.thumb} />}
												<Text variant="secondary" size="xs">
													{row.files.length} {row.files.length === 1 ? "image" : "images"}
												</Text>
											</td>
											<td style={styles.cell}>
												<Input
													aria-label={`Title for row ${index + 1}`}
													size="sm"
													value={row.title}
													disabled={running}
													onChange={(event) => override(row.key, { title: event.target.value })}
												/>
											</td>
											<td style={styles.cell}>
												<Input
													aria-label={`Slug for row ${index + 1}`}
													size="sm"
													value={row.slug}
													disabled={running}
													onChange={(event) => override(row.key, { slug: event.target.value })}
												/>
											</td>
											{config.numberField && <td style={styles.cell}>{row.number ?? "–"}</td>}
											{publishMode === "schedule" && (
												<td style={styles.cell}>
													{row.releaseAt
														? `${formatDate(row.releaseAt)}${isDue(row.releaseAt) ? " (backdated)" : ""}`
														: "–"}
												</td>
											)}
											<td style={styles.cell}>
												{result?.state === "done" && <Text variant="success">Created</Text>}
												{result?.state === "failed" && (
													<Text variant="error">Failed: {result.message}</Text>
												)}
												{!result && (
													<Text variant={row.state === "conflict" ? "error" : "secondary"}>
														{row.state === "new" ? (row.note ?? "Ready") : row.note}
													</Text>
												)}
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
				)}

				{progress && (
					<div style={{ display: "grid", gap: "0.25rem" }}>
						<progress max={progress.total} value={progress.done} style={{ width: "100%" }} />
						<Text variant="secondary" size="sm">
							{progress.done + 1} of {progress.total}: {progress.text}
						</Text>
					</div>
				)}

				<div style={styles.row}>
					<Button
						variant="primary"
						onClick={() => void run()}
						disabled={
							running || reading !== null || toCreate.length === 0 || missingSeries || badSchedule
						}
					>
						{running
							? "Creating…"
							: `Create ${toCreate.length} ${toCreate.length === 1 ? "comic" : "comics"}`}
					</Button>
					{running && (
						<Button
							variant="secondary"
							onClick={() => {
								stopRequested.current = true;
							}}
						>
							Stop after this one
						</Button>
					)}
					{missingSeries && <Text variant="secondary">Choose a series first.</Text>}
					{badSchedule && <Text variant="secondary">Set the first release and the weekdays.</Text>}
				</div>
			</section>

			{recent.length > 0 && (
				<section style={styles.section}>
					<Text variant="heading3" as="h2">
						Recent uploads
					</Text>
					<Text variant="secondary" size="sm">
						Uploads from the last {BATCH_RETENTION_DAYS} days, by anyone. Undo moves a batch's
						comics to the trash, where they can be restored. Deleting them for good from here frees
						their slugs for a fresh upload. Their images stay in the media library either way.
					</Text>
					{batchError && (
						<Banner variant="error" title="That didn't finish" description={batchError} />
					)}
					{recent.map(({ batch, live, trashed }) => {
						const action: BatchAction = live.length > 0 ? "trash" : "delete";
						const count = action === "trash" ? live.length : trashed.length;
						const comics = `${count} ${count === 1 ? "comic" : "comics"}`;
						const total = batch.entries.length;
						const seriesName = seriesOptions.find((option) => option.value === batch.series)?.label;
						const asking = confirm?.batch === batch.id && confirm.action === action;
						return (
							<div key={batch.id} style={styles.row}>
								<Text>
									{formatDate(new Date(batch.createdAt))} · {total}{" "}
									{total === 1 ? "comic" : "comics"}
									{batch.series ? ` in ${seriesName ?? batch.series}` : ""}
									{batch.by.name ? ` · by ${batch.by.name}` : ""}
									{live.length === 0
										? " · in the trash"
										: trashed.length > 0
											? ` · ${trashed.length} in the trash`
											: ""}
								</Text>
								{asking ? (
									<>
										<Button
											variant="destructive"
											size="sm"
											onClick={() => void batchAction(batch, action)}
											disabled={busy !== null || running}
										>
											{action === "trash"
												? `Move ${comics} to the trash`
												: `Delete ${comics} for good`}
										</Button>
										<Button variant="ghost" size="sm" onClick={() => setConfirm(null)}>
											Cancel
										</Button>
										{action === "delete" && (
											<Text variant="secondary" size="sm">
												This can't be undone.
											</Text>
										)}
									</>
								) : (
									<Button
										variant="secondary"
										size="sm"
										onClick={() => setConfirm({ batch: batch.id, action })}
										disabled={busy !== null || running}
									>
										{busy === batch.id
											? "Working…"
											: action === "trash"
												? "Undo"
												: "Delete for good"}
									</Button>
								)}
							</div>
						);
					})}
				</section>
			)}
			{recent.length === 0 && batchError && (
				<Banner variant="error" title="That didn't finish" description={batchError} />
			)}
		</div>
	);
}
