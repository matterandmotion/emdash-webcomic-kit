/**
 * An import plan: what an importer will create, worked out from the source
 * alone, before anything is uploaded. Every importer (WordPress, Tapas)
 * produces one, and the same runner carries it out.
 */

export interface ImageSource {
	url: string;
	alt: string;
}

export interface PlannedSeries {
	slug: string;
	title: string;
	/** HTML. */
	description: string;
	cover?: ImageSource;
}

export interface PlannedChapter {
	/** The chapter entry's slug (also stored in each comic's `chapter` field). */
	slug: string;
	series: string;
	title: string;
	number: number;
	/** The parent grouping, such as a book, for nested chapters. */
	part?: string;
}

export type KitTaxonomy = "characters" | "locations" | "comic_tags" | "content_warnings";

export interface PlannedTerm {
	taxonomy: KitTaxonomy;
	slug: string;
	label: string;
}

export interface PlannedComment {
	/** The source's comment ID, unique within the import. */
	id: string;
	/** The source's parent comment ID, if it's a reply. */
	parent?: string;
	author: string;
	email: string;
	body: string;
	/** ISO 8601, UTC. */
	date: string;
	status: "approved" | "pending";
}

export interface PlannedComic {
	/** The source's ID for this comic, unique within the import. */
	sourceId: string;
	slug: string;
	title: string;
	series: string;
	chapter?: string;
	number: number;
	status: "published" | "scheduled" | "draft";
	/** ISO 8601, UTC: when it was or will be published. */
	date: string;
	pages: ImageSource[];
	hovertext: string;
	transcript: string;
	/** Creator notes, HTML. */
	notes: string;
	thumbnail?: ImageSource;
	buyPrintUrl?: string;
	terms: PlannedTerm[];
	/** The comic's old address, for redirects. */
	legacyUrl?: string;
	/** Old query-string addresses, such as `p=123`, for the redirect map. */
	legacyQueries: string[];
	/** The comic's address on a site the creator doesn't control, such as Tapas: listed with its new address after the import. */
	sourceUrl?: string;
	comments: PlannedComment[];
}

export interface ImportPlan {
	/** What the source is, for messages: "Comic Easel", "Toocheke", "Tapas". */
	sourceName: string;
	series: PlannedSeries[];
	chapters: PlannedChapter[];
	comics: PlannedComic[];
	/** Things the importer can't bring across, for the summary. */
	warnings: string[];
}
