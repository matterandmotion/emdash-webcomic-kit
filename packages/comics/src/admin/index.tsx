/**
 * The admin entry (`adminEntry`): field widgets for the comic editor and the
 * bulk upload page. A schema field opts in with `"widget": "mm-comics:<name>"`.
 * The site's build bundles this with the admin's own React and Kumo.
 */
import { BulkUploadPage } from "./BulkUploadPage.js";
import { ComicPagesField } from "./ComicPagesField.js";
import { ChapterField, SeriesField } from "./pickers.js";

export const fields = {
	"comic-pages": ComicPagesField,
	series: SeriesField,
	chapter: ChapterField,
};

/** Admin pages, by path (see `adminPages()` in the plugin entry). */
export const pages = {
	"/bulk-upload": BulkUploadPage,
};
