import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { attribute, decodeEntities, htmlToText, slugify, textToHtml } from "./text.js";
import type { ImportPlan, PlannedComic, PlannedComment, PlannedTerm } from "./types.js";

/**
 * Reading Tapas: the pages and JSON its own web app uses, worked out from a
 * public series (December 2026). Tapas closes on 31 March 2027 and has no
 * export, so this is the only way to bring a series across.
 *
 * - A series page (`/series/<name>`) carries the series' ID, title,
 *   description and cover, and renders its first episode.
 * - `/series/<id>/episodes?page=N&sort=OLDEST&max_limit=20` lists the
 *   episodes as JSON: ID, number (`scene`), title, publish date, thumbnail,
 *   whether it's free, and its comment count.
 * - An episode page (`/episode/<id>`) has the panel images (signed CDN
 *   links that expire after an hour), the creator's note and the tags.
 * - `/comment/<episode>?page=N&sort=OLDEST` and
 *   `/comment/<episode>/<comment>/replies` return comments as HTML in JSON.
 */

export const TAPAS_ORIGIN = "https://tapas.io";

/** Only Tapas and its CDN hosts are ever requested. */
export function isTapasUrl(address: string): boolean {
	try {
		const url = new URL(address);
		return (
			url.protocol === "https:" &&
			(url.hostname === "tapas.io" || url.hostname.endsWith(".tapas.io"))
		);
	} catch {
		return false;
	}
}

/** The series' name from its address: `https://tapas.io/series/<name>`. */
export function parseSeriesAddress(input: string): string | null {
	const text = input.trim();
	let url: URL;
	try {
		url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
	} catch {
		return null;
	}
	if (!["tapas.io", "www.tapas.io", "m.tapas.io"].includes(url.hostname)) return null;
	const match = /^\/series\/([A-Za-z0-9_-]+)(?:\/(?:info|episodes)?)?\/?$/.exec(url.pathname);
	return match?.[1] ?? null;
}

export interface TapasSeriesInfo {
	id: number;
	/** The name in the series' address. */
	name: string;
	title: string;
	/** Plain text. */
	description: string;
	coverUrl: string;
	/** False for a novel. */
	comic: boolean;
}

/** The settings object Tapas's page script starts with: `pandaWeb.episode({ … })`. */
function pageState(html: string): string {
	const start = html.indexOf("pandaWeb.episode(");
	if (start === -1) return "";
	const end = html.indexOf("});", start);
	return html.slice(start, end === -1 ? undefined : end);
}

function unescapeScript(value: string, quote: string): string {
	const body = quote === "'" ? value.replaceAll("\\'", "'").replace(/(^|[^\\])"/g, '$1\\"') : value;
	try {
		return JSON.parse(`"${body}"`) as string;
	} catch {
		return value;
	}
}

function scriptValue(html: string, key: string): string | undefined {
	const match = new RegExp(
		`\\b${key}\\s*:\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|'((?:[^'\\\\]|\\\\.)*)'|([\\w.-]+))`,
	).exec(pageState(html));
	if (!match) return undefined;
	if (match[1] !== undefined) return unescapeScript(match[1], '"');
	if (match[2] !== undefined) return unescapeScript(match[2], "'");
	return match[3];
}

/** The first element whose class list has `className`, from its opening tag to `</tag>`. */
function elementByClass(html: string, className: string, tag = "[a-z0-9]+"): string | undefined {
	const open = new RegExp(
		`<(${tag})\\b[^>]*\\bclass="[^"]*\\b${className}\\b[^"]*"[^>]*>`,
		"i",
	).exec(html);
	if (!open) return undefined;
	const start = open.index + open[0].length;
	const end = html.indexOf(`</${open[1]}>`, start);
	return end === -1 ? undefined : html.slice(start, end);
}

export function parseSeriesPage(html: string, name: string): TapasSeriesInfo | null {
	const id = Number(scriptValue(html, "seriesId"));
	if (!Number.isInteger(id) || id <= 0) return null;
	const header = elementByClass(html, "title-wrapper", "div") ?? "";
	const title =
		htmlToText(elementByClass(header, "title", "a") ?? "") ||
		scriptValue(html, "seriesTitle") ||
		name;
	const thumb = elementByClass(html, "thumb-wrapper", "div") ?? "";
	const cover = /<img\b[^>]*>/i.exec(thumb)?.[0];
	return {
		id,
		name,
		title,
		description: htmlToText(elementByClass(html, "js-series-description", "div") ?? ""),
		coverUrl: cover ? attribute(cover, "src") : "",
		comic: scriptValue(html, "comic") !== "false",
	};
}

export interface TapasEpisodeSummary {
	id: number;
	/** The episode number. */
	scene: number;
	title: string;
	/** ISO 8601, UTC. */
	publishDate: string;
	thumbUrl: string;
	free: boolean;
	mustPay: boolean;
	nsfw: boolean;
	mature: boolean;
	scheduled: boolean;
	earlyAccess: boolean;
	commentCount: number;
}

interface ListResponse {
	data?: {
		pagination?: { page?: number; has_next?: boolean };
		episodes?: Array<Record<string, unknown>>;
	};
}

export function parseEpisodeList(json: unknown): {
	episodes: TapasEpisodeSummary[];
	hasNext: boolean;
	nextPage?: number;
} {
	const data = (json as ListResponse)?.data;
	if (!data || !Array.isArray(data.episodes)) {
		throw new Error("Tapas's episode list didn't come back in the expected shape.");
	}
	const episodes = data.episodes.map((raw) => {
		const date = new Date(String(raw.publish_date ?? ""));
		return {
			id: Number(raw.id),
			scene: Number(raw.scene),
			title: String(raw.title ?? ""),
			publishDate: Number.isNaN(date.getTime()) ? "" : date.toISOString(),
			thumbUrl: String(raw.thumb_url ?? ""),
			free: raw.free === true,
			mustPay: raw.must_pay === true,
			nsfw: raw.nsfw === true,
			mature: raw.mature === true,
			scheduled: raw.scheduled === true,
			earlyAccess: raw.early_access === true,
			commentCount: Number(raw.comment_cnt) || 0,
		};
	});
	const page = data.pagination?.page;
	return {
		episodes: episodes.filter((episode) => Number.isInteger(episode.id) && episode.id > 0),
		hasNext: data.pagination?.has_next === true,
		...(typeof page === "number" ? { nextPage: page } : {}),
	};
}

/** Why an episode can't be imported, or null when it can. */
export function unavailableReason(episode: TapasEpisodeSummary): string | null {
	if (episode.scheduled || episode.earlyAccess) return "not public yet";
	if (episode.nsfw || episode.mature) return "mature (Tapas only shows it to signed-in readers)";
	if (!episode.free || episode.mustPay) return "locked (paid or Wait Until Free)";
	return null;
}

export interface TapasPanel {
	url: string;
	width?: number;
	height?: number;
}

export interface TapasEpisodePage {
	id: number;
	panels: TapasPanel[];
	/** The creator's note, plain text. */
	note: string;
	tags: string[];
	locked: boolean;
	mature: boolean;
}

export function parseEpisodePage(html: string): TapasEpisodePage | null {
	const wrap = /<div\b[^>]*\bid="episode-(\d+)"[^>]*>/i.exec(html);
	if (!wrap?.[0] || !wrap[1]) return null;
	const article = elementByClass(html, "viewer__body", "article") ?? "";
	const panels: TapasPanel[] = [];
	for (const match of article.matchAll(/<img\b[^>]*>/gi)) {
		const tag = match[0];
		if (!/\bclass="[^"]*\bcontent__img\b/i.test(tag)) continue;
		const src = attribute(tag, "data-src") || attribute(tag, "src");
		if (!src || src.startsWith("data:")) continue;
		const width = Number(attribute(tag, "data-width"));
		const height = Number(attribute(tag, "data-height"));
		panels.push({
			url: src,
			...(width > 0 ? { width } : {}),
			...(height > 0 ? { height } : {}),
		});
	}
	const tags = htmlToText(elementByClass(html, "tags", "div") ?? "")
		.split(/\s+/)
		.map((tag) => tag.replace(/^#/, "").trim())
		.filter(Boolean);
	return {
		id: Number(wrap[1]),
		panels,
		note: htmlToText(elementByClass(html, "js-episode-story", "p") ?? ""),
		tags: [...new Set(tags)],
		locked:
			attribute(wrap[0], "data-is-rental") === "true" ||
			/episode\s*:\s*\{[^}]*?\bfree\s*:\s*false/s.test(pageState(html)),
		mature:
			attribute(wrap[0], "data-ep-is-mature") === "true" ||
			/episode\s*:\s*\{[^}]*?\bnsfw\s*:\s*true/s.test(pageState(html)),
	};
}

export interface TapasComment {
	id: string;
	/** The comment it replies to. */
	parent?: string;
	author: string;
	/** As Tapas shows it: "Feb 25, 2014", or "3 hours ago" for recent ones. */
	date: string;
	/** Plain text. */
	body: string;
	/** How many replies Tapas says it has (top-level comments only). */
	replies: number;
}

interface CommentResponse {
	data?: { html?: string; pagination?: { page?: number; has_next?: boolean } };
}

/** Comments, or replies, from one page of Tapas's comment JSON. */
export function parseComments(json: unknown): {
	comments: TapasComment[];
	hasNext: boolean;
	nextPage?: number;
} {
	const data = (json as CommentResponse)?.data;
	if (!data || typeof data.html !== "string") {
		throw new Error("Tapas's comments didn't come back in the expected shape.");
	}
	const html = data.html;
	const replyCounts = new Map<string, number>();
	for (const match of html.matchAll(/data-reply-cnt="(\d+)"\s+data-id="(\d+)"/g)) {
		if (match[1] && match[2]) replyCounts.set(match[2], Number(match[1]));
	}
	const boxes = [...html.matchAll(/\bid="comment-box-(\d+)"/g)];
	const comments: TapasComment[] = [];
	boxes.forEach((box, index) => {
		const id = box[1];
		if (!id || box.index === undefined) return;
		const chunk = html.slice(box.index, boxes[index + 1]?.index ?? html.length);
		const author = decodeEntities(
			/class="writer__name"[^>]*>([^<]*)</.exec(chunk)?.[1] ?? "",
		).trim();
		const date = decodeEntities(/class="writer__date"[^>]*>([^<]*)</.exec(chunk)?.[1] ?? "").trim();
		const body = htmlToText(elementByClass(chunk, "js-comment-body", "div") ?? "");
		if (!body) return;
		comments.push({
			id,
			author: author || "Anonymous",
			date,
			body,
			replies: replyCounts.get(id) ?? 0,
		});
	});
	const page = data.pagination?.page;
	return {
		comments,
		hasNext: data.pagination?.has_next === true,
		...(typeof page === "number" ? { nextPage: page } : {}),
	};
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAY = 86_400_000;
const UNITS: Record<string, number> = {
	second: 1000,
	minute: 60_000,
	hour: 3_600_000,
	day: 86_400_000,
	week: 604_800_000,
	month: 2_592_000_000,
	year: 31_536_000_000,
};

/**
 * A comment's date as ISO 8601. Tapas shows days ("Feb 25, 2014"), taken as
 * noon UTC, or times relative to when the page was fetched ("3 hours ago").
 * Anything else falls back to `fallback`.
 */
export function commentDate(shown: string, fetchedAt: string, fallback: string): string {
	const text = shown.trim().toLowerCase();
	const absolute = /^([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(text);
	if (absolute?.[1] && absolute[2] && absolute[3]) {
		const month = MONTHS.indexOf(absolute[1]);
		if (month >= 0) {
			return new Date(Date.UTC(Number(absolute[3]), month, Number(absolute[2]), 12)).toISOString();
		}
	}
	const base = Date.parse(fetchedAt);
	if (!Number.isNaN(base)) {
		if (text === "just now" || text === "now") return new Date(base).toISOString();
		if (text === "yesterday") return new Date(base - DAY).toISOString();
		const relative = /^(an?|\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago$/.exec(text);
		if (relative?.[1] && relative[2]) {
			const count = /^an?$/.test(relative[1]) ? 1 : Number(relative[1]);
			return new Date(base - count * (UNITS[relative[2]] ?? 0)).toISOString();
		}
	}
	return fallback;
}

/** What's saved for each downloaded episode, in `episodes/<id>.json`. */
export interface TapasEpisodeRecord {
	id: number;
	/** When the episode page was fetched, for relative comment dates. */
	fetchedAt: string;
	/** Panel files, relative to the download folder. */
	panels: Array<{ file: string; width?: number; height?: number }>;
	note: string;
	tags: string[];
	thumbnail?: string;
	/** Absent when comments weren't downloaded. */
	comments?: Array<Omit<TapasComment, "replies">>;
	/** Why it wasn't downloaded, when Tapas wouldn't show it. */
	skipped?: string;
}

/** A downloaded series: what `downloadTapasSeries` leaves on disk. */
export interface TapasArchive {
	dir: string;
	series: TapasSeriesInfo & { cover?: string };
	episodes: TapasEpisodeSummary[];
	records: Map<number, TapasEpisodeRecord>;
}

export interface TapasPlanOptions {
	series?: string | undefined;
	seriesTitle?: string | undefined;
	skipComments?: boolean;
}

function countWarnings(reasons: Map<string, number>, what = "episode"): string[] {
	return [...reasons].map(
		([reason, count]) => `${count} ${what}${count === 1 ? "" : "s"} skipped: ${reason}.`,
	);
}

/**
 * An import plan from a downloaded series. Episodes keep their Tapas
 * numbers, so a locked episode left behind leaves a gap that can be filled
 * later.
 */
export function planTapas(archive: TapasArchive, options: TapasPlanOptions = {}): ImportPlan {
	const seriesSlug =
		options.series || slugify(archive.series.title) || slugify(archive.series.name);
	const fileUrl = (file: string) => pathToFileURL(join(archive.dir, file)).href;
	const skipped = new Map<string, number>();
	const skip = (reason: string) => skipped.set(reason, (skipped.get(reason) ?? 0) + 1);
	const usedSlugs = new Set<string>();
	const comics: PlannedComic[] = [];

	for (const episode of archive.episodes.toSorted((a, b) => a.scene - b.scene)) {
		const unavailable = unavailableReason(episode);
		if (unavailable) {
			skip(unavailable);
			continue;
		}
		const record = archive.records.get(episode.id);
		if (!record) {
			skip("not downloaded yet; run the import again");
			continue;
		}
		if (record.skipped) {
			skip(record.skipped);
			continue;
		}
		if (record.panels.length === 0) {
			skip("no images on the page");
			continue;
		}
		let slug = slugify(episode.title) || `episode-${episode.scene}`;
		if (usedSlugs.has(slug)) slug = `${slug}-${episode.scene}`;
		usedSlugs.add(slug);

		const terms: PlannedTerm[] = [];
		for (const tag of record.tags) {
			const tagSlug = slugify(tag);
			if (tagSlug && !terms.some((term) => term.slug === tagSlug)) {
				terms.push({ taxonomy: "comic_tags", slug: tagSlug, label: tag });
			}
		}

		const comments: PlannedComment[] = [];
		if (!options.skipComments) {
			for (const comment of record.comments ?? []) {
				comments.push({
					id: comment.id,
					...(comment.parent ? { parent: comment.parent } : {}),
					author: comment.author,
					email: "",
					body: comment.body,
					date: commentDate(comment.date, record.fetchedAt, episode.publishDate),
					status: "approved",
				});
			}
		}

		comics.push({
			sourceId: String(episode.id),
			slug,
			title: episode.title || `Episode ${episode.scene}`,
			series: seriesSlug,
			number: episode.scene,
			status: "published",
			date: episode.publishDate || record.fetchedAt,
			pages: record.panels.map((panel) => ({ url: fileUrl(panel.file), alt: "" })),
			hovertext: "",
			transcript: "",
			notes: textToHtml(record.note),
			...(record.thumbnail ? { thumbnail: { url: fileUrl(record.thumbnail), alt: "" } } : {}),
			terms,
			legacyQueries: [],
			sourceUrl: `${TAPAS_ORIGIN}/episode/${episode.id}`,
			comments,
		});
	}

	return {
		sourceName: "Tapas",
		series: [
			{
				slug: seriesSlug,
				title: options.seriesTitle || archive.series.title,
				description: textToHtml(archive.series.description),
				...(archive.series.cover ? { cover: { url: fileUrl(archive.series.cover), alt: "" } } : {}),
			},
		],
		chapters: [],
		comics,
		warnings: countWarnings(skipped),
	};
}
