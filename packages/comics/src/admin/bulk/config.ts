/**
 * Finds the comic collections in the admin manifest, and their fields, from
 * the widgets the schema already uses. No plugin options to keep in step.
 */

/** The parts of EmDash's admin manifest this reads. */
export interface ManifestLike {
	timezone?: string | undefined;
	/** Installed plugins by ID. */
	plugins?: Record<string, { enabled?: boolean | undefined }> | undefined;
	collections: Record<
		string,
		{
			label: string;
			titleField?: string | undefined;
			fields: Record<
				string,
				{
					kind: string;
					type?: string | undefined;
					widget?: string | undefined;
					options?: unknown;
				}
			>;
		}
	>;
}

export interface ComicCollection {
	collection: string;
	label: string;
	titleField: string;
	pagesField: string;
	seriesField?: string | undefined;
	seriesCollection?: string | undefined;
	chapterField?: string | undefined;
	chaptersCollection?: string | undefined;
	numberField?: string | undefined;
	/** `early_access_at`, the release profile's date field, when the collection has it. */
	earlyAccessField?: string | undefined;
}

const PLUGIN = "mm-comics";

/** `emdash-releases`, as the site's config installs it. */
export const RELEASES_PLUGIN = "mm-releases";

/** Whether `emdash-releases` is installed and enabled, so release slots and early access apply. */
export function releasesEnabled(manifest: ManifestLike): boolean {
	const plugin = manifest.plugins?.[RELEASES_PLUGIN];
	return plugin !== undefined && plugin.enabled !== false;
}

function optionString(options: unknown, key: string): string | undefined {
	if (!options || typeof options !== "object" || Array.isArray(options)) return undefined;
	const value = (options as Record<string, unknown>)[key];
	return typeof value === "string" && value ? value : undefined;
}

/**
 * Every collection with a field using the comic pages widget. Series and
 * chapter fields are found by their pickers (or the names `series` and
 * `chapter`), the number field by the name `number`.
 */
export function findComicCollections(manifest: ManifestLike): ComicCollection[] {
	const found: ComicCollection[] = [];
	for (const [collection, info] of Object.entries(manifest.collections)) {
		const fields = Object.entries(info.fields);
		const byWidget = (name: string) =>
			fields.find(([, field]) => field.widget === `${PLUGIN}:${name}`);
		const pages = byWidget("comic-pages");
		if (!pages) continue;

		const named = (slug: string, kind: string) =>
			fields.find(([name, field]) => name === slug && field.kind === kind);
		const series = byWidget("series") ?? named("series", "string");
		const chapter = byWidget("chapter") ?? named("chapter", "string");
		const number = named("number", "number");
		const earlyAccess = named("early_access_at", "datetime");
		const existing = (slug: string | undefined) =>
			slug && manifest.collections[slug] ? slug : undefined;

		const titleField = info.titleField ?? (info.fields.title ? "title" : undefined);
		found.push({
			collection,
			label: info.label,
			titleField: titleField ?? "title",
			pagesField: pages[0],
			seriesField: series?.[0],
			seriesCollection: series
				? existing(optionString(series[1].options, "collection") ?? "series")
				: undefined,
			chapterField: chapter?.[0],
			chaptersCollection: chapter
				? existing(optionString(chapter[1].options, "collection") ?? "chapters")
				: undefined,
			numberField: number?.[0],
			earlyAccessField: earlyAccess?.[0],
		});
	}
	return found;
}
