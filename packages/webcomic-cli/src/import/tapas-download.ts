import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { extname, join } from "node:path";
import {
	isTapasUrl,
	parseComments,
	parseEpisodeList,
	parseEpisodePage,
	parseSeriesPage,
	TAPAS_ORIGIN,
	type TapasArchive,
	type TapasComment,
	type TapasEpisodePage,
	type TapasEpisodeRecord,
	type TapasEpisodeSummary,
	type TapasSeriesInfo,
	unavailableReason,
} from "./tapas.js";

/**
 * Downloads a Tapas series into a folder: its episode list, every episode's
 * panels, thumbnail, creator's note, tags and comments. Requests to Tapas are
 * spaced out, and when Tapas asks for a pause (429, 503, or a 403 that
 * clears with time) the download waits and tries again. Each episode is saved
 * as soon as it's done, so a stopped download carries on where it stopped.
 * The folder doubles as the creator's own copy of the series.
 */

const USER_AGENT = "emdash-webcomic-cli (site import)";

/** Tapas turned requests away for too long; running again later carries on. */
export class TapasRefusedError extends Error {
	override name = "TapasRefusedError";
}

export interface TapasClientOptions {
	fetch?: typeof fetch;
	sleep?: (ms: number) => Promise<void>;
	/** The gap between requests to tapas.io itself, in ms. Its image CDN isn't spaced. */
	delay?: number;
	/** How many pauses to wait out for one request before giving up. */
	patience?: number;
	log?: (message: string) => void;
}

export class TapasClient {
	readonly #fetch: typeof fetch;
	readonly #sleep: (ms: number) => Promise<void>;
	readonly #delay: number;
	readonly #patience: number;
	readonly #log: (message: string) => void;
	#last = 0;

	constructor(options: TapasClientOptions = {}) {
		this.#fetch = options.fetch ?? globalThis.fetch;
		this.#sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
		this.#delay = options.delay ?? 1000;
		this.#patience = options.patience ?? 5;
		this.#log = options.log ?? (() => {});
	}

	async #request(address: string, accept: string): Promise<Response> {
		if (!isTapasUrl(address)) throw new Error(`Not a Tapas address: ${address}`);
		const spaced = new URL(address).hostname === "tapas.io";
		let pauses = 0;
		let failures = 0;
		for (;;) {
			if (spaced) {
				const wait = this.#last + this.#delay - Date.now();
				if (wait > 0) await this.#sleep(wait);
				this.#last = Date.now();
			}
			let response: Response;
			try {
				response = await this.#fetch(address, {
					headers: { "User-Agent": USER_AGENT, Accept: accept },
					signal: AbortSignal.timeout(60_000),
				});
			} catch (error) {
				failures++;
				if (failures > 2) {
					const cause = (error as { cause?: { code?: string } }).cause?.code;
					throw new Error(
						`Couldn't reach Tapas (${address}): ${cause ?? (error as Error).message}`,
					);
				}
				await this.#sleep(2000 * failures);
				continue;
			}
			if (response.status === 429 || response.status === 503 || response.status === 403) {
				pauses++;
				if (pauses > this.#patience) {
					throw new TapasRefusedError(
						`Tapas kept turning requests away (${response.status} for ${address}). Progress is saved; run the same command again later to carry on.`,
					);
				}
				const asked = Number(response.headers.get("retry-after"));
				const seconds = Math.min(900, Math.max(15, asked > 0 ? asked : 45));
				this.#log(`Tapas asked for a pause (${response.status}); waiting ${seconds} s…`);
				await this.#sleep(seconds * 1000);
				continue;
			}
			if (response.status >= 500 && failures < 2) {
				failures++;
				await this.#sleep(2000 * failures);
				continue;
			}
			return response;
		}
	}

	/** A page's HTML, or null when Tapas has no such page. */
	async page(path: string): Promise<string | null> {
		const response = await this.#request(`${TAPAS_ORIGIN}${path}`, "text/html");
		// Tapas sends missing and broken pages to /error.
		if (response.status === 404 || new URL(response.url || TAPAS_ORIGIN).pathname === "/error") {
			return null;
		}
		if (!response.ok) throw new Error(`Tapas returned ${response.status} for ${path}`);
		return response.text();
	}

	async json(path: string): Promise<unknown> {
		const response = await this.#request(
			`${TAPAS_ORIGIN}${path}`,
			"application/json, text/javascript, */*;",
		);
		if (!response.ok) throw new Error(`Tapas returned ${response.status} for ${path}`);
		const body = (await response.json()) as { code?: number; msg?: string };
		if (typeof body.code === "number" && body.code !== 200) {
			throw new Error(`Tapas answered ${body.code} for ${path}${body.msg ? `: ${body.msg}` : ""}`);
		}
		return body;
	}

	/** Saves an image to `file`. */
	async download(address: string, file: string): Promise<void> {
		const response = await this.#request(address, "image/*");
		if (!response.ok) throw new Error(`${address.split("?")[0]} returned ${response.status}`);
		const type = response.headers.get("content-type") ?? "";
		if (!type.startsWith("image/")) {
			throw new Error(`${address.split("?")[0]} isn't an image (${type || "unknown type"})`);
		}
		writeFileSync(file, new Uint8Array(await response.arrayBuffer()));
	}
}

export interface TapasSeriesListing {
	series: TapasSeriesInfo;
	episodes: TapasEpisodeSummary[];
	/** The series page renders the first episode; kept to save a request. */
	firstEpisode: TapasEpisodePage | null;
}

/** The series and its episode list: a few requests, nothing downloaded. */
export async function readTapasSeries(
	client: TapasClient,
	name: string,
): Promise<TapasSeriesListing> {
	const html = await client.page(`/series/${name}`);
	const series = html ? parseSeriesPage(html, name) : null;
	if (!html || !series) {
		throw new Error(
			`https://tapas.io/series/${name} didn't load as a Tapas series. Check the address; mature series only show to signed-in readers, which the importer can't do.`,
		);
	}
	if (!series.comic) {
		throw new Error(`“${series.title}” is a Tapas novel. The importer brings comics only.`);
	}
	const episodes: TapasEpisodeSummary[] = [];
	const seen = new Set<number>();
	let page = 1;
	for (let guard = 0; guard < 10_000; guard++) {
		const list = parseEpisodeList(
			await client.json(`/series/${series.id}/episodes?page=${page}&sort=OLDEST&max_limit=20`),
		);
		let added = 0;
		for (const episode of list.episodes) {
			if (seen.has(episode.id)) continue;
			seen.add(episode.id);
			episodes.push(episode);
			added++;
		}
		if (!list.hasNext || added === 0) break;
		page = list.nextPage && list.nextPage > page ? list.nextPage : page + 1;
	}
	return { series, episodes, firstEpisode: parseEpisodePage(html) };
}

async function readAllComments(
	client: TapasClient,
	episodeId: number,
): Promise<Array<Omit<TapasComment, "replies">>> {
	const all: Array<Omit<TapasComment, "replies">> = [];
	const seen = new Set<string>();
	const keep = (comment: TapasComment, parent?: string) => {
		if (seen.has(comment.id)) return false;
		seen.add(comment.id);
		const { replies: _replies, ...rest } = comment;
		all.push(parent ? { ...rest, parent } : rest);
		return true;
	};
	let page = 1;
	for (let guard = 0; guard < 10_000; guard++) {
		const result = parseComments(
			await client.json(`/comment/${episodeId}?page=${page}&sort=OLDEST`),
		);
		let added = 0;
		for (const comment of result.comments) {
			if (!keep(comment)) continue;
			added++;
			if (comment.replies === 0) continue;
			let replyPage = 1;
			for (let replyGuard = 0; replyGuard < 1000; replyGuard++) {
				const replies = parseComments(
					await client.json(`/comment/${episodeId}/${comment.id}/replies?page=${replyPage}`),
				);
				let newReplies = 0;
				for (const reply of replies.comments) if (keep(reply, comment.id)) newReplies++;
				if (!replies.hasNext || newReplies === 0) break;
				replyPage =
					replies.nextPage && replies.nextPage > replyPage ? replies.nextPage : replyPage + 1;
			}
		}
		if (!result.hasNext || added === 0) break;
		page = result.nextPage && result.nextPage > page ? result.nextPage : page + 1;
	}
	return all;
}

const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".gif", ".webp", ".avif"]);

function extensionOf(address: string): string {
	const ext = extname(new URL(address).pathname).toLowerCase();
	return IMAGE_EXTENSIONS.has(ext) ? ext : ".jpg";
}

function writeJson(path: string, value: unknown): void {
	const temporary = `${path}.tmp`;
	writeFileSync(temporary, `${JSON.stringify(value, null, "\t")}\n`);
	renameSync(temporary, path);
}

function readJson<T>(path: string): T | null {
	try {
		return JSON.parse(readFileSync(path, "utf8")) as T;
	} catch {
		return null;
	}
}

interface SavedSeries {
	series: TapasSeriesInfo & { cover?: string };
	episodes: TapasEpisodeSummary[];
}

/** A series downloaded earlier, read back from its folder. */
export function loadTapasArchive(dir: string): TapasArchive | null {
	const saved = readJson<SavedSeries>(join(dir, "series.json"));
	if (!saved) return null;
	const records = new Map<number, TapasEpisodeRecord>();
	const episodesDir = join(dir, "episodes");
	if (existsSync(episodesDir)) {
		for (const name of readdirSync(episodesDir)) {
			if (!name.endsWith(".json")) continue;
			const record = readJson<TapasEpisodeRecord>(join(episodesDir, name));
			if (record) records.set(record.id, record);
		}
	}
	return { dir, series: saved.series, episodes: saved.episodes, records };
}

/** The size of a folder's files, in bytes. */
export function folderSize(dir: string): number {
	let total = 0;
	if (!existsSync(dir)) return 0;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const path = join(dir, entry.name);
		total += entry.isDirectory() ? folderSize(path) : statSync(path).size;
	}
	return total;
}

export interface DownloadOptions {
	client: TapasClient;
	/** Where the series goes: `series.json`, `episodes/`, `media/`. */
	dir: string;
	listing: TapasSeriesListing;
	comments: boolean;
	log?: (message: string) => void;
	now?: () => Date;
}

export interface DownloadResult {
	archive: TapasArchive;
	/** Episodes newly downloaded this run. */
	downloaded: number;
	failed: Array<{ title: string; error: string }>;
}

export async function downloadTapasSeries(options: DownloadOptions): Promise<DownloadResult> {
	const { client, dir, listing } = options;
	const log = options.log ?? (() => {});
	const now = options.now ?? (() => new Date());
	mkdirSync(join(dir, "episodes"), { recursive: true });
	mkdirSync(join(dir, "media"), { recursive: true });

	const previous = readJson<SavedSeries>(join(dir, "series.json"));
	const series: SavedSeries["series"] = { ...listing.series };
	if (previous?.series.cover && existsSync(join(dir, previous.series.cover))) {
		series.cover = previous.series.cover;
	} else if (listing.series.coverUrl) {
		const file = `media/cover${extensionOf(listing.series.coverUrl)}`;
		try {
			await client.download(listing.series.coverUrl, join(dir, file));
			series.cover = file;
		} catch (error) {
			if (error instanceof TapasRefusedError) throw error;
			log(`The series cover couldn't be downloaded: ${(error as Error).message}`);
		}
	}
	writeJson(join(dir, "series.json"), { series, episodes: listing.episodes } satisfies SavedSeries);

	const result: DownloadResult = {
		archive: { dir, series, episodes: listing.episodes, records: new Map() },
		downloaded: 0,
		failed: [],
	};
	const wanted = listing.episodes
		.filter((episode) => !unavailableReason(episode))
		.toSorted((a, b) => a.scene - b.scene);

	for (const [index, episode] of wanted.entries()) {
		const path = join(dir, "episodes", `${episode.id}.json`);
		const saved = readJson<TapasEpisodeRecord>(path);
		const needsComments =
			options.comments && episode.commentCount > 0 && !saved?.skipped && !saved?.comments;
		if (saved && !needsComments) continue;
		const label = `[${index + 1}/${wanted.length}] ${episode.title || `Episode ${episode.scene}`}`;
		try {
			if (saved) {
				log(`${label}: comments`);
				saved.comments = await readAllComments(client, episode.id);
				writeJson(path, saved);
				continue;
			}
			log(label);
			const fetchedAt = now().toISOString();
			const page =
				listing.firstEpisode?.id === episode.id
					? listing.firstEpisode
					: parseEpisodePage((await client.page(`/episode/${episode.id}`)) ?? "");
			const record: TapasEpisodeRecord = {
				id: episode.id,
				fetchedAt,
				panels: [],
				note: page?.note ?? "",
				tags: page?.tags ?? [],
			};
			if (!page) {
				record.skipped = "Tapas wouldn't show the page";
			} else if (page.mature) {
				record.skipped = "mature (Tapas only shows it to signed-in readers)";
			} else if (page.locked) {
				record.skipped = "locked (paid or Wait Until Free)";
			} else {
				// Panel links expire after an hour, so they're fetched straight away.
				for (const [n, panel] of page.panels.entries()) {
					const file = `media/${episode.id}-${String(n + 1).padStart(3, "0")}${extensionOf(panel.url)}`;
					await client.download(panel.url, join(dir, file));
					record.panels.push({
						file,
						...(panel.width ? { width: panel.width } : {}),
						...(panel.height ? { height: panel.height } : {}),
					});
				}
				if (episode.thumbUrl) {
					const file = `media/${episode.id}-thumb${extensionOf(episode.thumbUrl)}`;
					try {
						await client.download(episode.thumbUrl, join(dir, file));
						record.thumbnail = file;
					} catch (error) {
						if (error instanceof TapasRefusedError) throw error;
					}
				}
				if (options.comments) {
					record.comments =
						episode.commentCount > 0 ? await readAllComments(client, episode.id) : [];
				}
			}
			writeJson(path, record);
			result.downloaded++;
		} catch (error) {
			if (error instanceof TapasRefusedError) throw error;
			result.failed.push({ title: episode.title, error: (error as Error).message });
		}
	}

	const archive = loadTapasArchive(dir);
	if (archive) result.archive = archive;
	return result;
}
