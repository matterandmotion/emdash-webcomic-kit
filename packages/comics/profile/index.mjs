/**
 * The schema emdash-comics expects, for setup tools (the webcomic CLI's doctor
 * and migrate commands) and templates. Plain JavaScript so Node scripts can
 * import it without a build step. Collection and field definitions match the
 * body of EmDash's schema REST API and `CollectionDefinition` in
 * `@matterandmotion/emdash-plugin-toolkit`.
 *
 * Numbering and navigation fields (`series`, `number`) come from the serial
 * profile in `@matterandmotion/emdash-series/profile`; merge both with the
 * toolkit's `mergeDefinitions`, this profile first so its editor widgets win.
 */

export const PLUGIN_ID = "mm-comics";

const SLUG = /^[a-z][a-z0-9_]*$/;

function assertSlug(value, what) {
	if (typeof value !== "string" || !SLUG.test(value)) {
		throw new TypeError(
			`${what} must be a lowercase slug (a-z, 0-9, _), got ${JSON.stringify(value)}`,
		);
	}
	return value;
}

function widget(name) {
	return `${PLUGIN_ID}:${name}`;
}

function seriesPicker() {
	return {
		slug: "series",
		label: "Series",
		type: "string",
		required: true,
		indexed: true,
		widget: widget("series"),
	};
}

/** The `pages` repeater: one item per page, or per segment of a tall strip. */
export const PAGES_FIELD = Object.freeze({
	slug: "pages",
	label: "Pages",
	type: "repeater",
	widget: widget("comic-pages"),
	validation: {
		minItems: 1,
		subFields: [
			{ slug: "image", label: "Image", type: "image" },
			{ slug: "alt", label: "Alt text", type: "string" },
			{ slug: "transcript", label: "Transcript", type: "text" },
			{ slug: "hovertext", label: "Hover text", type: "string" },
		],
	},
});

/**
 * Collections and fields for comics.
 *
 * - The comic collection gets the pages repeater (edited with the comic pages
 *   widget), a searchable `transcript_text` that the plugin fills from the
 *   pages, a thumbnail, creator notes and print and original sale links, plus
 *   series and chapter pickers on the serial profile's fields.
 * - The series collection gets a reading direction, a rating and credits.
 * - The chapters collection gets the series picker.
 * - The cast collection holds characters: a name, portrait, bio, series and
 *   first appearance.
 *
 * @param {import("./index.d.mts").ComicProfileOptions} [options]
 * @returns {import("./index.d.mts").CollectionDefinition[]}
 */
export function comicProfile(options = {}) {
	const collection = assertSlug(options.collection ?? "comics", "collection");
	const seriesCollection = assertSlug(options.seriesCollection ?? "series", "seriesCollection");
	const chaptersCollection =
		options.chaptersCollection === false
			? null
			: assertSlug(options.chaptersCollection ?? "chapters", "chaptersCollection");
	const castCollection =
		options.castCollection === false
			? null
			: assertSlug(options.castCollection ?? "cast", "castCollection");

	const definitions = [
		{
			slug: collection,
			label: "Comics",
			labelSingular: "Comic",
			fields: [
				seriesPicker(),
				...(chaptersCollection
					? [
							{
								slug: "chapter",
								label: "Chapter",
								type: "string",
								indexed: true,
								widget: widget("chapter"),
							},
						]
					: []),
				structuredClone(PAGES_FIELD),
				{
					slug: "transcript_text",
					label: "Transcript (search)",
					type: "text",
					searchable: true,
				},
				{ slug: "thumbnail", label: "Thumbnail", type: "image" },
				{ slug: "notes", label: "Creator notes", type: "portableText" },
				{ slug: "buy_print_url", label: "Buy print URL", type: "url" },
				{ slug: "buy_original_url", label: "Buy original URL", type: "url" },
			],
		},
		{
			slug: seriesCollection,
			label: "Series",
			labelSingular: "Series",
			fields: [
				{
					slug: "reading_direction",
					label: "Reading direction",
					type: "select",
					validation: { options: ["ltr", "rtl", "vertical"] },
				},
				{
					slug: "rating",
					label: "Rating",
					type: "select",
					validation: { options: ["all-ages", "teen", "mature"] },
				},
				{
					slug: "credits",
					label: "Credits",
					type: "repeater",
					validation: {
						subFields: [
							{ slug: "name", label: "Name", type: "string" },
							{ slug: "role", label: "Role", type: "string" },
						],
					},
				},
			],
		},
	];

	if (chaptersCollection) {
		definitions.push({
			slug: chaptersCollection,
			label: "Chapters",
			labelSingular: "Chapter",
			fields: [seriesPicker()],
		});
	}

	if (castCollection) {
		definitions.push({
			slug: castCollection,
			label: "Cast",
			labelSingular: "Character",
			fields: [
				{ slug: "title", label: "Name", type: "string", required: true, searchable: true },
				{ slug: "portrait", label: "Portrait", type: "image" },
				{ slug: "bio", label: "Bio", type: "portableText" },
				{ ...seriesPicker(), required: false },
				{ slug: "first_appearance", label: "First appearance (number)", type: "integer" },
			],
		});
	}

	return definitions;
}

/**
 * Flat taxonomies for comics: characters, locations, tags and content
 * warnings. The reader components show content warnings before a comic.
 *
 * @param {{ collection?: string }} [options]
 * @returns {import("./index.d.mts").TaxonomyDefinition[]}
 */
export function comicTaxonomies(options = {}) {
	const collection = assertSlug(options.collection ?? "comics", "collection");
	const taxonomy = (name, label, labelSingular) => ({
		name,
		label,
		labelSingular,
		hierarchical: false,
		collections: [collection],
	});
	return [
		taxonomy("characters", "Characters", "Character"),
		taxonomy("locations", "Locations", "Location"),
		taxonomy("comic_tags", "Comic tags", "Comic tag"),
		taxonomy("content_warnings", "Content warnings", "Content warning"),
	];
}
