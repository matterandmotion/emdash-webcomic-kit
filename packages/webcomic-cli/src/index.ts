/**
 * The CLI's building blocks, for scripts and tests. Most people want the
 * `emdash-webcomic` command instead.
 */
export { type Io, main } from "./cli.js";
export { type Connection, connect, resolveConnection } from "./connection.js";
export {
	chooseDatabase,
	D1Database,
	type Database,
	defaultSqlitePath,
	SqliteDatabase,
} from "./database.js";
export { type Check, type CheckStatus, runDoctor } from "./doctor.js";
export {
	type CommentRow,
	checkCommentsTable,
	commentRows,
	insertStatements,
} from "./import/comments.js";
export { MediaFetcher } from "./import/media.js";
export { type RunResult, runImport } from "./import/run.js";
export { StateFile } from "./import/state.js";
export {
	parseComments,
	parseEpisodeList,
	parseEpisodePage,
	parseSeriesAddress,
	parseSeriesPage,
	planTapas,
	type TapasArchive,
	type TapasEpisodeRecord,
	type TapasEpisodeSummary,
} from "./import/tapas.js";
export {
	downloadTapasSeries,
	loadTapasArchive,
	readTapasSeries,
	TapasClient,
	TapasRefusedError,
} from "./import/tapas-download.js";
export type {
	ImageSource,
	ImportPlan,
	PlannedChapter,
	PlannedComic,
	PlannedComment,
	PlannedSeries,
	PlannedTerm,
} from "./import/types.js";
export { detectSource, planWordPress, type WordPressOptions } from "./import/wordpress.js";
export { parseWxr, readWxrFile, type Wxr } from "./import/wxr.js";
export { applyMigrate, type MigratePlan, planMigrate } from "./migrate.js";
export {
	type Change,
	type Conflict,
	describeChange,
	planSchema,
	planSettings,
	planTaxonomies,
} from "./plan.js";
export { readWranglerConfig, topLevelRoutes } from "./project.js";
export {
	DEFAULT_KIT,
	desiredSchema,
	desiredTaxonomies,
	KIT_PLUGINS,
	type KitOptions,
	navigationIndex,
	settingRules,
} from "./requirements.js";
export { Site, SiteError } from "./site.js";
