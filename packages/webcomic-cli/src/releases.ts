import type { CollectionDefinition, FieldDefinition } from "@matterandmotion/emdash-plugin-toolkit";

/**
 * The release profile: the fields `emdash-releases` reads, for `doctor` and
 * `migrate` on sites that install it.
 *
 * A copy of `releaseProfile()` from `@matterandmotion/emdash-releases/profile`,
 * made while that package wasn't on npm. `test/releases.test.ts` compares this
 * copy with the published profile (a dev dependency), so the two can't drift
 * apart. Now that emdash-releases is published, the CLI could depend on it and
 * import `releaseProfile()`, as `requirements.ts` does for the serial profile,
 * and delete this file.
 */

export const RELEASES_PLUGIN_ID = "mm-releases";

/** Fields each comic collection gets. */
export const RELEASE_INSTALLMENT_FIELDS: readonly FieldDefinition[] = Object.freeze([
	{ slug: "early_access_at", label: "Early access from", type: "datetime", indexed: true },
	{ slug: "access_tier", label: "Access tier", type: "string" },
	{ slug: "members_only", label: "Members only", type: "boolean" },
]);

/** Fields the series collection gets. */
export const RELEASE_SERIES_FIELDS: readonly FieldDefinition[] = Object.freeze([
	{
		slug: "early_access_days",
		label: "Early access (days)",
		type: "integer",
		validation: { min: 0, max: 366 },
	},
	{ slug: "early_access_tier", label: "Early access tier", type: "string" },
	{ slug: "release_schedule", label: "Release schedule", type: "string" },
	{ slug: "on_hiatus", label: "On hiatus", type: "boolean" },
	{ slug: "hiatus_until", label: "Hiatus until", type: "datetime" },
	{ slug: "hiatus_note", label: "Hiatus note", type: "string" },
]);

function labelFor(slug: string): string {
	const words = slug.replaceAll("_", " ");
	return words.charAt(0).toUpperCase() + words.slice(1);
}

/** `releaseProfile({ installmentCollections: [collection], seriesCollection })`. */
export function releaseDefinitions(options: {
	collection: string;
	seriesCollection: string;
}): CollectionDefinition[] {
	return [
		{
			slug: options.seriesCollection,
			label: "Series",
			labelSingular: "Series",
			fields: RELEASE_SERIES_FIELDS.map((field) => structuredClone(field)),
		},
		{
			slug: options.collection,
			label: labelFor(options.collection),
			fields: RELEASE_INSTALLMENT_FIELDS.map((field) => structuredClone(field)),
		},
	];
}

/** Whether a field of a collection belongs to the release profile. */
export function isReleaseField(
	options: { collection: string; seriesCollection: string },
	collection: string,
	field: string,
): boolean {
	const fields =
		collection === options.seriesCollection
			? RELEASE_SERIES_FIELDS
			: collection === options.collection
				? RELEASE_INSTALLMENT_FIELDS
				: [];
	return fields.some((definition) => definition.slug === field);
}
