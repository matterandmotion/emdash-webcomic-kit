import type {
	ImageSource,
	ImportPlan,
	KitTaxonomy,
	PlannedChapter,
	PlannedComic,
	PlannedComment,
	PlannedSeries,
	PlannedTerm,
} from "./types.js";
import type { Wxr, WxrComment, WxrItem, WxrTerm } from "./wxr.js";

/**
 * Maps a WordPress export from a comic plugin onto the kit's model. Each
 * supported plugin keeps comics as a custom post type with chapters,
 * characters and locations as taxonomies; they differ in where the image is
 * (research: webcomic_tooling_inventory §5):
 *
 * - Comic Easel and ComicPost: the featured image, or with the gallery option
 *   every attached image in menu order. Post content is the blog text.
 * - Toocheke: `<img>` tags in the post content; the blog text is in the
 *   `comic_blog_post_editor` meta, and series are `series` posts.
 * - Manga+Press: the featured image, with series as a taxonomy.
 */

export type WordPressSourceId = "comic-easel" | "toocheke" | "manga-press";

interface SourceProfile {
	id: WordPressSourceId;
	name: string;
	postType: string;
	chapters?: string;
	taxonomies: Partial<Record<string, KitTaxonomy>>;
	/** Where the comic's images are first looked for. */
	images: "featured" | "content";
}

const PROFILES: Record<WordPressSourceId, SourceProfile> = {
	"comic-easel": {
		id: "comic-easel",
		name: "Comic Easel",
		postType: "comic",
		chapters: "chapters",
		taxonomies: { characters: "characters", locations: "locations", post_tag: "comic_tags" },
		images: "featured",
	},
	toocheke: {
		id: "toocheke",
		name: "Toocheke",
		postType: "comic",
		chapters: "chapters",
		taxonomies: {
			comic_characters: "characters",
			comic_locations: "locations",
			comic_tags: "comic_tags",
		},
		images: "content",
	},
	"manga-press": {
		id: "manga-press",
		name: "Manga+Press",
		postType: "mangapress_comic",
		taxonomies: {},
		images: "featured",
	},
};

export const WORDPRESS_SOURCES = Object.keys(PROFILES) as WordPressSourceId[];

const TOOCHEKE_TAXONOMIES = new Set([
	"comic_characters",
	"comic_locations",
	"comic_tags",
	"collections",
]);
const TOOCHEKE_META = ["comic_blog_post_editor", "series_id", "desktop_comic_editor"];

/** Which comic plugin made the export, or null when there are no comics in it. */
export function detectSource(wxr: Wxr): WordPressSourceId | null {
	const comics = wxr.items.filter((item) => item.postType === "comic");
	if (comics.length > 0) {
		const toocheke =
			wxr.items.some((item) => item.postType === "series" || item.postType === "manga_series") ||
			wxr.terms.some((term) => TOOCHEKE_TAXONOMIES.has(term.taxonomy)) ||
			comics.some(
				(item) =>
					TOOCHEKE_META.some((key) => item.meta.has(key)) ||
					item.terms.some((term) => TOOCHEKE_TAXONOMIES.has(term.taxonomy)),
			);
		return toocheke ? "toocheke" : "comic-easel";
	}
	if (wxr.items.some((item) => item.postType === "mangapress_comic")) return "manga-press";
	return null;
}

/** Lowercase, hyphenated, ASCII where possible: how a slug is made from a name. */
export function slugify(text: string): string {
	return text
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.toLowerCase()
		.replace(/['’]/g, "")
		.replace(/[^\p{L}\p{N}]+/gu, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 100);
}

function decodeSlug(slug: string): string {
	try {
		return decodeURIComponent(slug);
	} catch {
		return slug;
	}
}

/** "2020-05-01 13:00:00" (UTC) → ISO 8601. Empty for WordPress's zero date. */
export function wpDateToIso(value: string): string {
	if (!value || value.startsWith("0000")) return "";
	const date = new Date(`${value.replace(" ", "T")}Z`);
	return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

const ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
	hellip: "…",
	mdash: "—",
	ndash: "–",
	rsquo: "’",
	lsquo: "‘",
	rdquo: "”",
	ldquo: "“",
};

export function decodeEntities(text: string): string {
	return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
		if (code[0] === "#") {
			const value =
				code[1] === "x" || code[1] === "X"
					? Number.parseInt(code.slice(2), 16)
					: Number.parseInt(code.slice(1), 10);
			return Number.isFinite(value) ? String.fromCodePoint(value) : match;
		}
		return ENTITIES[code.toLowerCase()] ?? match;
	});
}

/** Plain text from a bit of HTML: tags dropped, line breaks kept, entities decoded. */
export function htmlToText(html: string): string {
	return decodeEntities(
		html
			.replace(/<br\s*\/?>/gi, "\n")
			.replace(/<\/(p|div|li|h[1-6])>/gi, "\n")
			.replace(/<[^>]+>/g, ""),
	)
		.replace(/[ \t]+\n/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

function attribute(tag: string, name: string): string {
	const match = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(tag);
	return decodeEntities(match?.[2] ?? match?.[3] ?? "");
}

/** The images in a bit of HTML, in order. */
export function imagesInHtml(html: string): Array<{ src: string; alt: string }> {
	const images: Array<{ src: string; alt: string }> = [];
	for (const match of html.matchAll(/<img\b[^>]*>/gi)) {
		const src = attribute(match[0], "src");
		if (src) images.push({ src, alt: attribute(match[0], "alt") });
	}
	return images;
}

/** "page-1024x768.png" → "page.png": WordPress's resized copies point back to the original. */
function originalUpload(url: string): string {
	return url.replace(/-\d+x\d+(\.[a-z0-9]+)(\?.*)?$/i, "$1");
}

const IMAGE_EXTENSION = /\.(png|jpe?g|gif|webp|avif|bmp|tiff?)(\?.*)?$/i;

function isTruthyMeta(value: string | undefined): boolean {
	return Boolean(value && value !== "0" && value !== "false" && value !== "off");
}

interface ChapterUse {
	key: string;
	series: string;
	term: WxrTerm | null;
	slug: string;
	name: string;
	/** The date of the chapter's first comic, for ordering. */
	first: string;
}

interface Context {
	wxr: Wxr;
	profile: SourceProfile;
	attachments: Map<number, WxrItem>;
	attachmentsByUrl: Map<string, WxrItem>;
	children: Map<number, WxrItem[]>;
	termsByKey: Map<string, WxrTerm>;
}

function context(wxr: Wxr, profile: SourceProfile): Context {
	const attachments = new Map<number, WxrItem>();
	const attachmentsByUrl = new Map<string, WxrItem>();
	const children = new Map<number, WxrItem[]>();
	for (const item of wxr.items) {
		if (item.postType !== "attachment") continue;
		attachments.set(item.id, item);
		if (item.attachmentUrl) attachmentsByUrl.set(item.attachmentUrl, item);
		if (item.parent) {
			const list = children.get(item.parent) ?? [];
			list.push(item);
			children.set(item.parent, list);
		}
	}
	const termsByKey = new Map(wxr.terms.map((term) => [`${term.taxonomy}\u0000${term.slug}`, term]));
	return { wxr, profile, attachments, attachmentsByUrl, children, termsByKey };
}

function attachmentImage(attachment: WxrItem): ImageSource | null {
	if (!attachment.attachmentUrl) return null;
	return {
		url: attachment.attachmentUrl,
		alt: decodeEntities(attachment.meta.get("_wp_attachment_image_alt") ?? "").trim(),
	};
}

function featuredImage(ctx: Context, item: WxrItem): ImageSource | null {
	const id = Number.parseInt(item.meta.get("_thumbnail_id") ?? "", 10);
	const attachment = Number.isFinite(id) ? ctx.attachments.get(id) : undefined;
	return attachment ? attachmentImage(attachment) : null;
}

function contentImages(ctx: Context, html: string): ImageSource[] {
	return imagesInHtml(html).map(({ src, alt }) => {
		const attachment =
			ctx.attachmentsByUrl.get(src) ?? ctx.attachmentsByUrl.get(originalUpload(src));
		const fromLibrary = attachment ? attachmentImage(attachment) : null;
		return { url: fromLibrary?.url ?? src, alt: alt || fromLibrary?.alt || "" };
	});
}

function galleryImages(ctx: Context, item: WxrItem): ImageSource[] {
	return (ctx.children.get(item.id) ?? [])
		.filter((child) => IMAGE_EXTENSION.test(child.attachmentUrl))
		.toSorted((a, b) => a.menuOrder - b.menuOrder || a.id - b.id)
		.flatMap((child) => attachmentImage(child) ?? []);
}

function comicPages(ctx: Context, item: WxrItem): ImageSource[] {
	if (ctx.profile.images === "content") {
		const fromContent = contentImages(ctx, item.content);
		if (fromContent.length > 0) return fromContent;
		const featured = featuredImage(ctx, item);
		return featured ? [featured] : [];
	}
	if (ctx.profile.id === "comic-easel" && isTruthyMeta(item.meta.get("comic-gallery"))) {
		const gallery = galleryImages(ctx, item);
		if (gallery.length > 0) return gallery;
	}
	const featured = featuredImage(ctx, item);
	if (featured) return [featured];
	return contentImages(ctx, item.content);
}

function comicNotes(ctx: Context, item: WxrItem, pages: readonly ImageSource[]): string {
	if (ctx.profile.id === "toocheke") return item.meta.get("comic_blog_post_editor") ?? "";
	if (ctx.profile.images === "featured" && pages.length > 0) return item.content;
	// The images came from the content, so what's left of it is the note.
	return item.content.replace(/<img\b[^>]*>/gi, "");
}

function convertComments(comments: readonly WxrComment[]): PlannedComment[] {
	const planned: PlannedComment[] = [];
	for (const comment of comments) {
		if (comment.type && comment.type !== "comment") continue;
		if (comment.approved !== "1" && comment.approved !== "0") continue;
		const date = wpDateToIso(comment.dateGmt) || wpDateToIso(comment.date);
		if (!date || !comment.content.trim()) continue;
		planned.push({
			id: String(comment.id),
			...(comment.parent ? { parent: String(comment.parent) } : {}),
			author: decodeEntities(comment.author) || "Anonymous",
			email: comment.email,
			body: comment.content.trim(),
			date,
			status: comment.approved === "1" ? "approved" : "pending",
		});
	}
	return planned;
}

function legacyPath(link: string): string | undefined {
	try {
		const url = new URL(link);
		if (url.search || url.pathname === "/" || url.pathname === "") return undefined;
		return decodeURI(url.pathname);
	} catch {
		return undefined;
	}
}

export interface WordPressOptions {
	/** Force a source instead of detecting it. */
	source?: WordPressSourceId | undefined;
	/** Series for comics that don't name one. Default: the export's site title. */
	series?: string | undefined;
	seriesTitle?: string | undefined;
	/** Leave comments out. */
	skipComments?: boolean | undefined;
}

/** Works out what to import from a WordPress export. */
export function planWordPress(wxr: Wxr, options: WordPressOptions = {}): ImportPlan {
	const sourceId = options.source ?? detectSource(wxr);
	if (!sourceId) {
		throw new Error(
			"No comics found in this export. Supported: Comic Easel, ComicPost, Toocheke and Manga+Press (post types comic and mangapress_comic).",
		);
	}
	const profile = PROFILES[sourceId];
	const ctx = context(wxr, profile);
	const warnings: string[] = [];

	// Series.
	const series = new Map<string, PlannedSeries>();
	const defaultTitle = options.seriesTitle || decodeEntities(wxr.title) || "Comic";
	const defaultSlug = options.series || slugify(defaultTitle) || "comic";
	const fallbackSeries = (): string => {
		if (!series.has(defaultSlug)) {
			series.set(defaultSlug, { slug: defaultSlug, title: defaultTitle, description: "" });
		}
		return defaultSlug;
	};
	const toochekeSeries = new Map<number, string>();
	if (sourceId === "toocheke") {
		for (const item of wxr.items) {
			if (item.postType !== "series" || item.status === "trash") continue;
			const slug = decodeSlug(item.postName) || slugify(item.title);
			if (!slug) continue;
			toochekeSeries.set(item.id, slug);
			const cover = featuredImage(ctx, item);
			series.set(slug, {
				slug,
				title: decodeEntities(item.title) || slug,
				description: item.content,
				...(cover ? { cover } : {}),
			});
		}
	}
	const seriesOf = (item: WxrItem): string => {
		if (sourceId === "toocheke") {
			const id = Number.parseInt(item.meta.get("series_id") ?? "", 10);
			const slug = toochekeSeries.get(id);
			if (slug) return slug;
		}
		if (sourceId === "manga-press") {
			const term = item.terms.find((t) => t.taxonomy === "mangapress_series");
			if (term) {
				const slug = decodeSlug(term.slug);
				if (!series.has(slug)) {
					const full = ctx.termsByKey.get(`mangapress_series\u0000${term.slug}`);
					series.set(slug, {
						slug,
						title: decodeEntities(full?.name || term.name) || slug,
						description: full?.description ?? "",
					});
				}
				return slug;
			}
		}
		return fallbackSeries();
	};

	// Comics, oldest first.
	const items = wxr.items
		.filter((item) => item.postType === profile.postType)
		.toSorted(
			(a, b) =>
				(wpDateToIso(a.postDateGmt) || wpDateToIso(a.postDate)).localeCompare(
					wpDateToIso(b.postDateGmt) || wpDateToIso(b.postDate),
				) || a.id - b.id,
		);
	const skipped = new Map<string, number>();
	const skip = (reason: string) => skipped.set(reason, (skipped.get(reason) ?? 0) + 1);
	const comics: PlannedComic[] = [];
	const chapterUse = new Map<string, ChapterUse>();
	const numbers = new Map<string, number>();

	for (const item of items) {
		const status =
			item.status === "publish"
				? "published"
				: item.status === "future"
					? "scheduled"
					: item.status === "draft" || item.status === "pending" || item.status === "private"
						? "draft"
						: null;
		if (!status) {
			skip(`${item.status || "unknown"} status`);
			continue;
		}
		if (item.password && status !== "draft") {
			warnings.push(`"${item.title}" is password-protected, so it's imported as a draft.`);
		}
		if (item.meta.get("media_url")) {
			skip("embedded video or media instead of images");
			continue;
		}
		const pages = comicPages(ctx, item);
		if (pages.length === 0) {
			skip("no image found");
			continue;
		}
		const seriesSlug = seriesOf(item);
		const number = (numbers.get(seriesSlug) ?? 0) + 1;
		numbers.set(seriesSlug, number);
		const date =
			wpDateToIso(item.postDateGmt) || wpDateToIso(item.postDate) || new Date().toISOString();

		let chapter: string | undefined;
		if (profile.chapters) {
			const ref = item.terms.find((term) => term.taxonomy === profile.chapters);
			if (ref) {
				const key = `${seriesSlug}\u0000${ref.slug}`;
				if (!chapterUse.has(key)) {
					chapterUse.set(key, {
						key,
						series: seriesSlug,
						term: ctx.termsByKey.get(`${profile.chapters}\u0000${ref.slug}`) ?? null,
						slug: decodeSlug(ref.slug),
						name: ref.name,
						first: date,
					});
				}
				chapter = key;
			}
		}

		const terms: PlannedTerm[] = [];
		for (const ref of item.terms) {
			const taxonomy = profile.taxonomies[ref.taxonomy];
			if (!taxonomy) continue;
			const full = ctx.termsByKey.get(`${ref.taxonomy}\u0000${ref.slug}`);
			terms.push({
				taxonomy,
				slug: decodeSlug(ref.slug),
				label: decodeEntities(full?.name || ref.name) || decodeSlug(ref.slug),
			});
		}
		const warning = (item.meta.get("comic-content-warning") ?? "").trim();
		if (warning) {
			const label = decodeEntities(warning);
			terms.push({ taxonomy: "content_warnings", slug: slugify(label), label });
		}

		const hovertext = decodeEntities(
			item.meta.get("comic-hovertext") || item.meta.get("hovertext") || "",
		).trim();
		const transcript = htmlToText(item.meta.get("transcript") ?? "");
		const featured = featuredImage(ctx, item);
		const thumbnail =
			featured && !pages.some((page) => page.url === featured.url) ? featured : undefined;
		const buyPrintUrl = (item.meta.get("buy_print_url") ?? "").trim();
		const slug = decodeSlug(item.postName) || slugify(item.title) || `comic-${item.id}`;
		const legacyUrl = legacyPath(item.link);
		const queries = [`p=${item.id}`];
		if (item.postName) queries.push(`${profile.postType}=${item.postName}`);
		if (item.postName && profile.postType === "comic") queries.push(`comic=${item.postName}`);

		comics.push({
			sourceId: String(item.id),
			slug,
			title: decodeEntities(item.title) || slug,
			series: seriesSlug,
			...(chapter ? { chapter } : {}),
			number,
			status: item.password ? "draft" : status,
			date,
			pages,
			hovertext,
			transcript,
			notes: comicNotes(ctx, item, pages),
			...(thumbnail ? { thumbnail } : {}),
			...(/^https?:\/\//i.test(buyPrintUrl) ? { buyPrintUrl } : {}),
			terms,
			...(legacyUrl ? { legacyUrl } : {}),
			legacyQueries: [...new Set(queries)],
			comments: options.skipComments ? [] : convertComments(item.comments),
		});
	}

	// Chapters: numbered within their series by the order the source gives
	// (Toocheke's chapter-order), else by their first comic's date.
	const chapters: PlannedChapter[] = [];
	const chapterSlugs = new Map<string, string>();
	const bySeries = new Map<string, ChapterUse[]>();
	for (const use of chapterUse.values()) {
		const list = bySeries.get(use.series) ?? [];
		list.push(use);
		bySeries.set(use.series, list);
	}
	const usedSlugs = new Set<string>();
	for (const [seriesSlug, list] of bySeries) {
		const order = (use: ChapterUse) => {
			const value = Number.parseFloat(use.term?.meta.get("chapter-order") ?? "");
			return Number.isFinite(value) ? value : Number.POSITIVE_INFINITY;
		};
		list.sort((a, b) => order(a) - order(b) || a.first.localeCompare(b.first));
		list.forEach((use, index) => {
			// Chapter slugs are unique across series, so a clash gets the series' slug in front.
			const slug = usedSlugs.has(use.slug) ? `${seriesSlug}-${use.slug}` : use.slug;
			usedSlugs.add(slug);
			chapterSlugs.set(use.key, slug);
			const parent = use.term?.parent
				? ctx.termsByKey.get(`${profile.chapters}\u0000${use.term.parent}`)
				: undefined;
			chapters.push({
				slug,
				series: seriesSlug,
				title: decodeEntities(use.term?.name || use.name) || slug,
				number: index + 1,
				...(parent ? { part: decodeEntities(parent.name) } : {}),
			});
		});
	}
	for (const comic of comics) {
		if (comic.chapter) comic.chapter = chapterSlugs.get(comic.chapter) ?? comic.chapter;
	}

	for (const [reason, count] of skipped) {
		warnings.push(`${count} ${count === 1 ? "comic" : "comics"} skipped: ${reason}.`);
	}
	return {
		sourceName: profile.name,
		series: [...series.values()].filter((s) => comics.some((comic) => comic.series === s.slug)),
		chapters,
		comics,
		warnings,
	};
}
