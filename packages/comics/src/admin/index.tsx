/**
 * The admin entry (`adminEntry`): field widgets for the comic editor. A schema
 * field opts in with `"widget": "mm-comics:<name>"`. The site's build bundles
 * this with the admin's own React and Kumo.
 */
import { ComicPagesField } from "./ComicPagesField.js";
import { ChapterField, SeriesField } from "./pickers.js";

export const fields = {
	"comic-pages": ComicPagesField,
	series: SeriesField,
	chapter: ChapterField,
};
