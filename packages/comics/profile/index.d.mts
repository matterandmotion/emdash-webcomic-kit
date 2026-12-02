/** Matches the body of `POST /_emdash/api/schema/collections/:slug/fields`. */
export interface FieldDefinition {
	slug: string;
	label: string;
	type: string;
	required?: boolean;
	indexed?: boolean;
	searchable?: boolean;
	widget?: string;
	validation?: Record<string, unknown> | null;
}

/** Matches the body of `POST /_emdash/api/schema/collections`, plus the fields to create. */
export interface CollectionDefinition {
	slug: string;
	label: string;
	labelSingular?: string;
	fields: FieldDefinition[];
}

/** Matches the body of `POST /_emdash/api/taxonomies`. */
export interface TaxonomyDefinition {
	name: string;
	label: string;
	labelSingular: string;
	hierarchical: boolean;
	collections: string[];
}

export interface ComicProfileOptions {
	/** Default "comics". */
	collection?: string;
	/** Default "series". */
	seriesCollection?: string;
	/** Default "chapters"; false leaves chapters out. */
	chaptersCollection?: string | false;
	/** Default "cast"; false leaves the cast out. */
	castCollection?: string | false;
}

export declare const PLUGIN_ID: "mm-comics";
export declare const PAGES_FIELD: Readonly<FieldDefinition>;

export declare function comicProfile(options?: ComicProfileOptions): CollectionDefinition[];

export declare function comicTaxonomies(options?: { collection?: string }): TaxonomyDefinition[];
