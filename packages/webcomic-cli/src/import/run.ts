import { gutenbergToPortableText } from "@emdash-cms/gutenberg-to-portable-text";
import type { Database } from "../database.js";
import { DEFAULT_KIT, type KitOptions } from "../requirements.js";
import type { ContentSummary, Site, SiteCollectionWithFields } from "../site.js";
import { explain } from "../state.js";
import { checkCommentsTable, commentRows, insertStatements } from "./comments.js";
import { fingerprint, type MediaFetcher, sliceTall, toImageValue } from "./media.js";
import type { StateFile, UploadedSegment } from "./state.js";
import type { ImageSource, ImportPlan, PlannedComic, PlannedTerm } from "./types.js";

/**
 * Carries out an import plan against a site. Every step is recorded in the
 * state file as soon as it's done, so a stopped import resumes where it left
 * off and a finished one can be run again safely. A comic that fails is
 * reported and skipped; running the import again retries it.
 *
 * Comics are created as drafts, then their comments are written, then they're
 * published. Comments go into the database directly (see comments.ts), which
 * doesn't clear EmDash's caches; written before publishing, they're already
 * there when a comic's page and comment list are first rendered and cached.
 */

export interface RunContext {
	site: Site;
	fetcher: MediaFetcher;
	/** For comments. Without one, comments are left out. */
	database: Database | { reason: string };
	state: StateFile;
	/** Identifies this import, for stable comment IDs. */
	importKey: string;
	kit?: KitOptions;
	/** Group name for the redirects it adds. */
	redirectGroup?: string;
	log?: (message: string) => void;
	now?: Date;
}

export interface RunResult {
	comics: { published: number; scheduled: number; drafts: number };
	/** Comics whose slug was already taken on the site. */
	existing: string[];
	failed: Array<{ title: string; error: string }>;
	images: number;
	comments: { imported: number; skipped?: string };
	redirects: number;
	/** Old query-string addresses → new paths, for the template's middleware. */
	redirectMap: Record<string, string>;
	/** Each imported comic's address on its old host (such as Tapas) → its new path. */
	addresses: Record<string, string>;
	warnings: string[];
}

/** The fields a collection has, so the import only sets those that exist. */
function fieldSet(collection: SiteCollectionWithFields | null): Set<string> {
	return new Set(collection?.fields.map((field) => field.slug) ?? []);
}

function portableText(html: string): unknown[] | undefined {
	if (!html.trim()) return undefined;
	const blocks = gutenbergToPortableText(html);
	return blocks.length > 0 ? blocks : undefined;
}

function numberOf(item: ContentSummary): number {
	const value = item.data?.number;
	return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function seriesOf(item: ContentSummary): string | undefined {
	const value = item.data?.series;
	return typeof value === "string" ? value : undefined;
}

export async function runImport(plan: ImportPlan, ctx: RunContext): Promise<RunResult> {
	const { site, state: file } = ctx;
	const state = file.state;
	const kit = ctx.kit ?? DEFAULT_KIT;
	const log = ctx.log ?? (() => {});
	const now = ctx.now ?? new Date();
	const result: RunResult = {
		comics: { published: 0, scheduled: 0, drafts: 0 },
		existing: [],
		failed: [],
		images: 0,
		comments: { imported: 0 },
		redirects: 0,
		redirectMap: {},
		addresses: {},
		warnings: [],
	};
	const warn = (message: string) => {
		if (!result.warnings.includes(message)) result.warnings.push(message);
	};

	const [comicFields, seriesFields, chapterFields] = await Promise.all([
		site.collection(kit.collection).then(fieldSet),
		site.collection(kit.seriesCollection).then(fieldSet),
		site.collection(kit.chaptersCollection).then(fieldSet),
	]);
	if (!comicFields.has("pages")) {
		throw new Error(
			`The site has no ${kit.collection} collection with a pages field. Run \`emdash-webcomic migrate\` first.`,
		);
	}

	// What's on the site already, live and in the trash: slugs are unique across both.
	log("Reading the site's comics…");
	const existingComics = [
		...(await site.listAll(kit.collection)),
		...(await site.listAll(kit.collection, { trash: true })),
	];
	const comicsBySlug = new Map(
		existingComics.flatMap((item) => (item.slug ? [[item.slug, item]] : [])),
	);
	const existingChapters =
		chapterFields.size > 0
			? [
					...(await site.listAll(kit.chaptersCollection)),
					...(await site.listAll(kit.chaptersCollection, { trash: true })),
				]
			: [];
	const chaptersBySlug = new Map(
		existingChapters.flatMap((item) => (item.slug ? [[item.slug, item]] : [])),
	);
	for (const series of plan.series) {
		if (state.offsets[series.slug]) continue;
		const highest = (items: ContentSummary[]) =>
			items
				.filter((item) => seriesOf(item) === series.slug)
				.reduce((max, item) => Math.max(max, numberOf(item)), 0);
		state.offsets[series.slug] = {
			comics: highest(existingComics),
			chapters: highest(existingChapters),
		};
	}
	file.save();

	const uploadImage = async (image: ImageSource, slice: boolean): Promise<UploadedSegment[]> => {
		const saved = state.media[image.url];
		if (saved) return saved;
		const source = await ctx.fetcher.get(image.url);
		const hash = fingerprint(source.bytes);
		const sliced = slice ? await sliceTall(source) : { files: [source] };
		if (sliced.warning) warn(sliced.warning);
		const segments: UploadedSegment[] = [];
		for (const part of sliced.files) {
			const item = await site.uploadMedia(part.bytes, part.filename, part.mimeType, image.alt);
			segments.push({ value: toImageValue(item, image.alt), hash });
			result.images++;
		}
		state.media[image.url] = segments;
		file.save();
		return segments;
	};

	// Series.
	for (const series of plan.series) {
		if (state.series[series.slug]) continue;
		const found = await site.getContent(kit.seriesCollection, series.slug);
		if (found) {
			state.series[series.slug] = found.id;
		} else {
			log(`Creating the series ${series.title}…`);
			const data: Record<string, unknown> = { title: series.title };
			const synopsis = portableText(series.description);
			if (synopsis && seriesFields.has("synopsis")) data.synopsis = synopsis;
			if (series.cover && seriesFields.has("cover")) {
				try {
					data.cover = (await uploadImage(series.cover, false))[0]?.value;
				} catch (error) {
					warn(`The cover of ${series.title} couldn't be fetched: ${explain(error)}`);
				}
			}
			const created = await site.createContent(kit.seriesCollection, { slug: series.slug, data });
			await site.publishContent(kit.seriesCollection, created.id);
			state.series[series.slug] = created.id;
		}
		file.save();
	}

	// Chapters.
	for (const chapter of plan.chapters) {
		if (state.chapters[chapter.slug] || chapterFields.size === 0) continue;
		let slug = chapter.slug;
		const clash = chaptersBySlug.get(slug);
		if (clash && seriesOf(clash) !== chapter.series) slug = `${chapter.series}-${chapter.slug}`;
		const found = chaptersBySlug.get(slug);
		if (found && seriesOf(found) === chapter.series) {
			state.chapters[chapter.slug] = slug;
		} else if (found) {
			throw new Error(`The chapter slug "${slug}" is taken by another series' chapter.`);
		} else {
			log(`Creating the chapter ${chapter.title}…`);
			const offset = state.offsets[chapter.series]?.chapters ?? 0;
			const data: Record<string, unknown> = {
				title: chapter.title,
				series: chapter.series,
				number: offset + chapter.number,
			};
			if (chapter.part && chapterFields.has("part")) data.part = chapter.part;
			const created = await site.createContent(kit.chaptersCollection, { slug, data });
			await site.publishContent(kit.chaptersCollection, created.id);
			state.chapters[chapter.slug] = slug;
		}
		file.save();
	}

	// Terms.
	const taxonomies = new Map((await site.taxonomies()).map((t) => [t.name, t]));
	const neededTerms = new Map<string, PlannedTerm>();
	for (const comic of plan.comics) {
		for (const term of comic.terms) neededTerms.set(`${term.taxonomy}/${term.slug}`, term);
	}
	const loadedTaxonomies = new Map<string, Map<string, string>>();
	for (const [key, term] of neededTerms) {
		if (state.terms[key]) continue;
		const taxonomy = taxonomies.get(term.taxonomy);
		if (!taxonomy?.collections.includes(kit.collection)) {
			warn(
				`The ${term.taxonomy} taxonomy isn't on ${kit.collection}, so those terms were left out. Run \`emdash-webcomic migrate\` and import again.`,
			);
			continue;
		}
		try {
			let bySlug = loadedTaxonomies.get(term.taxonomy);
			if (!bySlug) {
				bySlug = new Map((await site.terms(term.taxonomy)).map((t) => [t.slug, t.id]));
				loadedTaxonomies.set(term.taxonomy, bySlug);
			}
			const id =
				bySlug.get(term.slug) ??
				(await site.createTerm(term.taxonomy, { slug: term.slug, label: term.label })).id;
			bySlug.set(term.slug, id);
			state.terms[key] = id;
		} catch (error) {
			warn(`The ${term.taxonomy} term "${term.label}" couldn't be added: ${explain(error)}`);
			continue;
		}
		file.save();
	}

	// Comics, created as drafts.
	const total = plan.comics.length;
	const created: Array<{ comic: PlannedComic; id: string }> = [];
	for (const [index, comic] of plan.comics.entries()) {
		const progress = state.comics[comic.sourceId];
		if (progress?.done) continue;
		const existing = comicsBySlug.get(comic.slug);
		if (existing && existing.id !== progress?.id) {
			result.existing.push(comic.slug);
			continue;
		}
		log(`[${index + 1}/${total}] ${comic.title}`);
		try {
			created.push({ comic, id: await createComic(comic, progress?.id) });
		} catch (error) {
			result.failed.push({ title: comic.title, error: explain(error) });
		}
	}

	async function createComic(comic: PlannedComic, existingId: string | undefined) {
		let id = existingId;
		if (!id) {
			const pages: Array<Record<string, unknown>> = [];
			for (const [i, image] of comic.pages.entries()) {
				const segments = await uploadImage(image, true);
				segments.forEach((segment, j) => {
					const first = i === 0 && j === 0;
					pages.push({
						image: segment.value,
						alt: image.alt,
						transcript: first ? comic.transcript : "",
						hovertext: first ? comic.hovertext : "",
						sourceHash: segment.hash,
					});
				});
			}
			const data: Record<string, unknown> = {
				title: comic.title,
				series: comic.series,
				number: (state.offsets[comic.series]?.comics ?? 0) + comic.number,
				pages,
			};
			const chapter = comic.chapter ? state.chapters[comic.chapter] : undefined;
			if (chapter && comicFields.has("chapter")) data.chapter = chapter;
			const notes = portableText(comic.notes);
			if (notes && comicFields.has("notes")) data.notes = notes;
			if (comic.buyPrintUrl && comicFields.has("buy_print_url"))
				data.buy_print_url = comic.buyPrintUrl;
			if (comic.thumbnail && comicFields.has("thumbnail")) {
				try {
					data.thumbnail = (await uploadImage(comic.thumbnail, false))[0]?.value;
				} catch (error) {
					warn(`A thumbnail couldn't be fetched (${comic.title}): ${explain(error)}`);
				}
			}
			const entry = await site.createContent(kit.collection, { slug: comic.slug, data });
			id = entry.id;
			state.comics[comic.sourceId] = { id, slug: comic.slug, done: false };
			file.save();
		}

		const byTaxonomy = new Map<string, string[]>();
		for (const term of comic.terms) {
			const termId = state.terms[`${term.taxonomy}/${term.slug}`];
			if (!termId) continue;
			const ids = byTaxonomy.get(term.taxonomy) ?? [];
			if (!ids.includes(termId)) ids.push(termId);
			byTaxonomy.set(term.taxonomy, ids);
		}
		for (const [taxonomy, ids] of byTaxonomy) {
			await site.setTerms(kit.collection, id, taxonomy, ids);
		}
		return id;
	}

	// Comments, for every comic on the site so far that still needs them. A
	// failure here is reported and doesn't stop the comics being published;
	// the next run writes the comments that are missing.
	const withComments = plan.comics.filter(
		(comic) =>
			comic.comments.length > 0 &&
			state.comics[comic.sourceId]?.id &&
			!state.comments[comic.sourceId],
	);
	if (withComments.length > 0) {
		const database = ctx.database;
		const reason =
			"reason" in database
				? `No database to write them to: ${database.reason}`
				: await checkCommentsTable(database).catch((error: unknown) => explain(error));
		if (reason || "reason" in database) {
			result.comments.skipped = reason ?? "No database";
		} else {
			log("Adding comments…");
			let batch: string[] = [];
			let batchComics: PlannedComic[] = [];
			let batchCount = 0;
			const flush = async () => {
				if (batch.length === 0) return;
				await database.executeBatch(batch);
				for (const comic of batchComics) state.comments[comic.sourceId] = true;
				result.comments.imported += batchCount;
				file.save();
				batch = [];
				batchComics = [];
				batchCount = 0;
			};
			try {
				for (const comic of withComments) {
					const contentId = state.comics[comic.sourceId]?.id;
					if (!contentId) continue;
					const rows = commentRows(ctx.importKey, kit.collection, contentId, comic.comments);
					batch.push(...insertStatements(rows));
					batchComics.push(comic);
					batchCount += rows.length;
					if (batch.length >= 200) await flush();
				}
				await flush();
			} catch (error) {
				result.comments.skipped = `Some couldn't be written (${explain(error)}). Run the same command again to add them.`;
			}
		}
	}

	// Publishing.
	if (created.length > 0) log("Publishing…");
	for (const { comic, id } of created) {
		try {
			if (comic.status === "scheduled" && Date.parse(comic.date) > now.getTime()) {
				await site.scheduleContent(kit.collection, id, comic.date);
				result.comics.scheduled++;
			} else if (comic.status === "draft") {
				result.comics.drafts++;
			} else {
				await site.publishContent(kit.collection, id, comic.date);
				result.comics.published++;
			}
			state.comics[comic.sourceId] = { id, slug: comic.slug, done: true };
			file.save();
		} catch (error) {
			result.failed.push({ title: comic.title, error: explain(error) });
		}
	}

	const imported = plan.comics.filter((comic) => state.comics[comic.sourceId]?.done);

	// Redirects: old paths through EmDash's redirects; old query-string
	// addresses into a map for the site's middleware.
	for (const comic of imported) {
		const destination = `/${comic.series}/${comic.slug}`;
		if (comic.sourceUrl) result.addresses[comic.sourceUrl] = destination;
		for (const query of comic.legacyQueries) result.redirectMap[`?${query}`] = destination;
		const source = comic.legacyUrl;
		if (!source || state.redirects[source]) continue;
		const bare = source.replace(/\/+$/, "") || "/";
		// The template already redirects /comic/<slug> to the comic.
		if (bare === destination || bare === `/comic/${comic.slug}`) continue;
		try {
			if (
				await site.createRedirect({
					source,
					destination,
					groupName: ctx.redirectGroup ?? "Import",
				})
			) {
				result.redirects++;
			}
			state.redirects[source] = true;
			file.save();
		} catch (error) {
			warn(`No redirect from ${source}: ${explain(error)}`);
		}
	}

	return result;
}
