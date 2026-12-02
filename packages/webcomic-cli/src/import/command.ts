import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Database } from "../database.js";
import { paint, type Style } from "../output.js";
import { DEFAULT_KIT } from "../requirements.js";
import type { Site } from "../site.js";
import { explain } from "../state.js";
import { MediaFetcher } from "./media.js";
import { runImport } from "./run.js";
import { StateFile } from "./state.js";
import { parseSeriesAddress, planTapas, unavailableReason } from "./tapas.js";
import {
	downloadTapasSeries,
	folderSize,
	readTapasSeries,
	TapasClient,
	type TapasSeriesListing,
} from "./tapas-download.js";
import { slugify } from "./text.js";
import type { ImportPlan } from "./types.js";
import { planWordPress, WORDPRESS_SOURCES, type WordPressSourceId } from "./wordpress.js";
import { readWxrFile } from "./wxr.js";

/** `emdash-webcomic import wordpress <file>` and `import tapas <series>`. */

export interface ImportCommandInput {
	file: string;
	/** Folder for state and redirect maps: the project, else the working folder. */
	workDir: string;
	routes: readonly string[];
	site: Site;
	database: Database | { reason: string };
	options: {
		series?: string | undefined;
		seriesTitle?: string | undefined;
		source?: string | undefined;
		uploads?: string | undefined;
		comments: boolean;
		dryRun: boolean;
		yes: boolean;
	};
	style: Style;
	interactive: boolean;
	stdout(text: string): void;
	stderr(text: string): void;
	prompt(question: string): Promise<string>;
	fetch?: typeof fetch;
}

function hashFile(path: string, extra: string): Promise<string> {
	return new Promise((resolve, reject) => {
		const hash = createHash("sha1");
		createReadStream(path)
			.on("data", (chunk) => hash.update(chunk))
			.on("error", reject)
			.on("end", () => resolve(hash.update(`\u0000${extra}`).digest("hex").slice(0, 16)));
	});
}

function plural(count: number, one: string, many = `${one}s`): string {
	return `${count} ${count === 1 ? one : many}`;
}

export function formatImportPlan(plan: ImportPlan, style: Style): string {
	const comics = plan.comics;
	const count = (status: string) => comics.filter((comic) => comic.status === status).length;
	const images = comics.reduce((sum, comic) => sum + comic.pages.length, 0);
	const comments = comics.reduce((sum, comic) => sum + comic.comments.length, 0);
	const lines = [`${paint(style, "bold", "From:")} ${plan.sourceName}`];
	for (const series of plan.series) {
		const inSeries = comics.filter((comic) => comic.series === series.slug);
		lines.push(
			`${paint(style, "bold", "Series:")} ${series.title} (/${series.slug}), ${plural(inSeries.length, "comic")}`,
		);
	}
	lines.push(
		`${paint(style, "bold", "Chapters:")} ${plan.chapters.length}`,
		`${paint(style, "bold", "Comics:")} ${count("published")} published, ${count("scheduled")} scheduled, ${count("draft")} drafts`,
		`${paint(style, "bold", "Images:")} ${images}`,
		`${paint(style, "bold", "Comments:")} ${comments}`,
	);
	if (comics.length > 0) {
		const first = comics[0];
		const last = comics.at(-1);
		lines.push(
			`${paint(style, "bold", "First and last:")} ${first?.title} (${first?.date.slice(0, 10)}) … ${last?.title} (${last?.date.slice(0, 10)})`,
		);
	}
	for (const warning of plan.warnings) lines.push(`${paint(style, "yellow", "!")} ${warning}`);
	return lines.join("\n");
}

export async function importWordPress(input: ImportCommandInput): Promise<number> {
	const { options, style } = input;
	if (options.source && !WORDPRESS_SOURCES.includes(options.source as WordPressSourceId)) {
		input.stderr(`--source must be one of: ${WORDPRESS_SOURCES.join(", ")}\n`);
		return 1;
	}
	if (options.series && !/^[a-z0-9][a-z0-9-]*$/.test(options.series)) {
		input.stderr("--series must be a slug: lowercase letters, numbers and hyphens.\n");
		return 1;
	}

	let plan: ImportPlan;
	let baseUrl = "";
	try {
		const wxr = await readWxrFile(input.file);
		baseUrl = wxr.baseSiteUrl || wxr.link;
		plan = planWordPress(wxr, {
			source: options.source as WordPressSourceId | undefined,
			series: options.series,
			seriesTitle: options.seriesTitle,
			skipComments: !options.comments,
		});
	} catch (error) {
		input.stderr(`${explain(error)}\n`);
		return 1;
	}
	input.stdout(`${formatImportPlan(plan, style)}\n`);

	const reserved = new Set(input.routes);
	const clashes = plan.series.filter((series) => reserved.has(series.slug));
	if (clashes.length > 0) {
		input.stderr(
			`\nThe series address /${clashes[0]?.slug} is one of the site's own pages. Choose another with --series <slug>.\n`,
		);
		return 1;
	}
	if (options.dryRun || plan.comics.length === 0) return 0;

	if (!options.yes) {
		if (!input.interactive) {
			input.stderr("\nPass --yes to import, or --dry-run to only see the summary.\n");
			return 1;
		}
		const answer = await input.prompt(
			`\nImport ${plural(plan.comics.length, "comic")} into ${input.site.url}? [y/N] `,
		);
		if (!/^y(es)?$/i.test(answer.trim())) {
			input.stdout("Nothing imported.\n");
			return 1;
		}
	}

	const key = `wordpress-${await hashFile(input.file, input.site.url)}`;
	const dir = join(input.workDir, ".emdash-webcomic", "imports");
	const { file: state, resumed } = StateFile.open(join(dir, `${key}.json`), input.site.url);
	if (resumed) input.stdout(`\nCarrying on from the last run (${state.path}).\n`);
	input.stdout("\n");

	const fetcher = new MediaFetcher({
		uploadsDir: options.uploads,
		baseUrl,
		...(input.fetch ? { fetch: input.fetch } : {}),
	});
	return runAndReport(plan, { input, key, dir, state, fetcher, comments: options.comments });
}

/**
 * The webcomic template's address map: its middleware redirects the
 * query-string addresses listed there (`?p=123`). Relative to the project.
 */
export const SITE_ADDRESS_MAP = join("src", "legacy-redirects.json");

/**
 * Adds addresses to the site's map, when the project has one. Returns how
 * many entries were added or changed, null when there's no map, or an error.
 */
export function addToSiteAddressMap(
	workDir: string,
	addresses: Readonly<Record<string, string>>,
): number | null | { error: string } {
	const path = join(workDir, SITE_ADDRESS_MAP);
	if (!existsSync(path)) return null;
	let map: Record<string, unknown>;
	try {
		const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
			return { error: `${SITE_ADDRESS_MAP} isn't a JSON object` };
		}
		map = parsed as Record<string, unknown>;
	} catch (error) {
		return { error: `${SITE_ADDRESS_MAP} isn't valid JSON (${explain(error)})` };
	}
	let changed = 0;
	for (const [address, destination] of Object.entries(addresses)) {
		if (map[address] === destination) continue;
		map[address] = destination;
		changed++;
	}
	if (changed > 0) writeFileSync(path, `${JSON.stringify(map, null, "\t")}\n`);
	return changed;
}

interface ReportContext {
	input: Pick<ImportCommandInput, "site" | "database" | "style" | "stdout" | "stderr" | "workDir">;
	key: string;
	/** The imports folder, for the address maps. */
	dir: string;
	state: StateFile;
	fetcher: MediaFetcher;
	comments: boolean;
	/** Extra lines for the end of the summary. */
	notes?: string[];
}

/** Runs a plan and prints what happened. The exit code: 1 when a comic failed. */
async function runAndReport(plan: ImportPlan, context: ReportContext): Promise<number> {
	const { input, key, dir } = context;
	const style = input.style;
	let result: Awaited<ReturnType<typeof runImport>>;
	try {
		result = await runImport(plan, {
			site: input.site,
			fetcher: context.fetcher,
			database: context.comments ? input.database : { reason: "--no-comments" },
			state: context.state,
			importKey: key,
			kit: DEFAULT_KIT,
			redirectGroup: `${plan.sourceName} import`,
			log: (message) => input.stdout(`${message}\n`),
		});
	} catch (error) {
		input.stderr(
			`\n${explain(error)}\nProgress is saved; run the same command again to carry on.\n`,
		);
		return 1;
	}

	const lines = ["", paint(style, "bold", "Imported:")];
	const { published, scheduled, drafts } = result.comics;
	lines.push(`  ${published} published, ${scheduled} scheduled, ${drafts} drafts`);
	lines.push(`  ${plural(result.images, "image")} uploaded`);
	if (context.comments) {
		lines.push(
			result.comments.skipped
				? `  ${paint(style, "yellow", "!")} Comments left out: ${result.comments.skipped}`
				: `  ${plural(result.comments.imported, "comment")}`,
		);
	}
	if (plan.comics.some((comic) => comic.legacyUrl || comic.legacyQueries.length > 0)) {
		lines.push(`  ${plural(result.redirects, "redirect")} from old addresses`);
	}
	const writeMap = (name: string, map: Record<string, string>): string | null => {
		if (Object.keys(map).length === 0) return null;
		mkdirSync(dir, { recursive: true });
		const path = join(dir, `${key}-${name}.json`);
		writeFileSync(path, `${JSON.stringify(map, null, "\t")}\n`);
		return path;
	};
	const redirectMap = writeMap("redirects", result.redirectMap);
	if (redirectMap) {
		const added = addToSiteAddressMap(input.workDir, result.redirectMap);
		if (added === null) {
			lines.push(
				`  Old query-string addresses (?p=…) and where they go: ${redirectMap}. A site built from the webcomic template redirects the ones listed in ${SITE_ADDRESS_MAP}.`,
			);
		} else if (typeof added === "object") {
			lines.push(
				`  ${paint(style, "yellow", "!")} Old query-string addresses (?p=…) weren't added to the site: ${added.error}. They're in ${redirectMap}.`,
			);
		} else if (added > 0) {
			lines.push(
				`  ${plural(added, "old query-string address", "old query-string addresses")} (?p=…) added to ${SITE_ADDRESS_MAP}. Commit it and deploy the site so those links redirect.`,
			);
		} else {
			lines.push(`  Old query-string addresses (?p=…) were already in ${SITE_ADDRESS_MAP}.`);
		}
	}
	const addresses = writeMap("addresses", result.addresses);
	if (addresses) lines.push(`  Old ${plan.sourceName} addresses and their new paths: ${addresses}`);
	if (result.existing.length > 0) {
		lines.push(
			`  ${paint(style, "yellow", "!")} ${plural(result.existing.length, "comic")} skipped because the site already has that slug: ${result.existing.slice(0, 5).join(", ")}${result.existing.length > 5 ? ", …" : ""}`,
		);
	}
	for (const warning of result.warnings) lines.push(`  ${paint(style, "yellow", "!")} ${warning}`);
	for (const failure of result.failed) {
		lines.push(`  ${paint(style, "red", "✗")} ${failure.title}: ${failure.error}`);
	}
	for (const note of context.notes ?? []) lines.push(`  ${note}`);
	if (result.failed.length > 0) {
		lines.push(
			"",
			`${plural(result.failed.length, "comic")} failed. Run the same command again to retry them.`,
		);
	}
	input.stdout(`${lines.join("\n")}\n`);
	return result.failed.length > 0 ? 1 : 0;
}

/** `emdash-webcomic import tapas <series address>`. */

export interface TapasCommandInput extends Omit<ImportCommandInput, "file" | "options"> {
	address: string;
	options: {
		series?: string | undefined;
		seriesTitle?: string | undefined;
		comments: boolean;
		confirmRights: boolean;
		dryRun: boolean;
		yes: boolean;
	};
	/** For tests: waits between requests to Tapas. */
	sleep?: (ms: number) => Promise<void>;
	/** For tests: the gap between requests to Tapas, in ms. */
	delay?: number;
}

function formatSize(bytes: number): string {
	if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
	if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
	return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function formatTapasListing(
	listing: TapasSeriesListing,
	seriesSlug: string,
	comments: boolean,
	style: Style,
): string {
	const available = listing.episodes.filter((episode) => !unavailableReason(episode));
	const skipped = new Map<string, number>();
	for (const episode of listing.episodes) {
		const reason = unavailableReason(episode);
		if (reason) skipped.set(reason, (skipped.get(reason) ?? 0) + 1);
	}
	const sorted = available.toSorted((a, b) => a.scene - b.scene);
	const first = sorted[0];
	const last = sorted.at(-1);
	const lines = [
		`${paint(style, "bold", "From:")} Tapas`,
		`${paint(style, "bold", "Series:")} ${listing.series.title} (/${seriesSlug}), ${plural(available.length, "episode")} to bring over`,
	];
	if (comments) {
		const count = available.reduce((sum, episode) => sum + episode.commentCount, 0);
		lines.push(`${paint(style, "bold", "Comments:")} about ${count}, by Tapas's count`);
	}
	if (first && last) {
		lines.push(
			`${paint(style, "bold", "First and last:")} ${first.title} (${first.publishDate.slice(0, 10)}) … ${last.title} (${last.publishDate.slice(0, 10)})`,
		);
	}
	for (const [reason, count] of skipped) {
		lines.push(
			`${paint(style, "yellow", "!")} ${plural(count, "episode")} left behind: ${reason}.`,
		);
	}
	return lines.join("\n");
}

export async function importTapas(input: TapasCommandInput): Promise<number> {
	const { options, style } = input;
	const name = parseSeriesAddress(input.address);
	if (!name) {
		input.stderr(
			`${input.address} isn't a Tapas series address. It looks like https://tapas.io/series/<name>.\n`,
		);
		return 1;
	}
	if (options.series && !/^[a-z0-9][a-z0-9-]*$/.test(options.series)) {
		input.stderr("--series must be a slug: lowercase letters, numbers and hyphens.\n");
		return 1;
	}

	const client = new TapasClient({
		...(input.fetch ? { fetch: input.fetch } : {}),
		...(input.sleep ? { sleep: input.sleep } : {}),
		...(input.delay !== undefined ? { delay: input.delay } : {}),
		log: (message) => input.stdout(`${message}\n`),
	});
	let listing: TapasSeriesListing;
	try {
		listing = await readTapasSeries(client, name);
	} catch (error) {
		input.stderr(`${explain(error)}\n`);
		return 1;
	}
	const seriesSlug =
		options.series || slugify(listing.series.title) || slugify(listing.series.name);
	input.stdout(`${formatTapasListing(listing, seriesSlug, options.comments, style)}\n`);

	if (input.routes.includes(seriesSlug)) {
		input.stderr(
			`\nThe series address /${seriesSlug} is one of the site's own pages. Choose another with --series <slug>.\n`,
		);
		return 1;
	}
	const dir = join(input.workDir, ".emdash-webcomic", "imports");
	const downloadDir = join(dir, `tapas-${listing.series.id}`);
	if (options.dryRun) {
		input.stdout(
			`\nThe import downloads the episodes into ${downloadDir} first, then adds them to the site.\n`,
		);
		return 0;
	}
	if (!listing.episodes.some((episode) => !unavailableReason(episode))) return 0;

	if (!options.confirmRights) {
		if (!input.interactive) {
			input.stderr(
				"\nImporting copies the series' images and text from Tapas. Pass --confirm-rights to confirm you created it or have its creator's permission.\n",
			);
			return 1;
		}
		const answer = await input.prompt(
			`\nDid you create “${listing.series.title}”, or do you have its creator's permission to copy it? [y/N] `,
		);
		if (!/^y(es)?$/i.test(answer.trim())) {
			input.stdout("Nothing imported.\n");
			return 1;
		}
	}
	if (!options.yes) {
		if (!input.interactive) {
			input.stderr("\nPass --yes to import, or --dry-run to only see the summary.\n");
			return 1;
		}
		const answer = await input.prompt(
			`\nDownload the series and import it into ${input.site.url}? [y/N] `,
		);
		if (!/^y(es)?$/i.test(answer.trim())) {
			input.stdout("Nothing imported.\n");
			return 1;
		}
	}

	input.stdout(`\nDownloading into ${downloadDir}…\n`);
	let download: Awaited<ReturnType<typeof downloadTapasSeries>>;
	try {
		download = await downloadTapasSeries({
			client,
			dir: downloadDir,
			listing,
			comments: options.comments,
			log: (message) => input.stdout(`${message}\n`),
		});
	} catch (error) {
		input.stderr(
			`\n${explain(error)}\nWhat's downloaded is kept; run the same command again to carry on.\n`,
		);
		return 1;
	}

	const plan = planTapas(download.archive, {
		series: seriesSlug,
		seriesTitle: options.seriesTitle,
		skipComments: !options.comments,
	});
	input.stdout(`\n${formatImportPlan(plan, style)}\n`);
	if (plan.comics.length === 0) {
		for (const failure of download.failed) {
			input.stdout(`  ${paint(style, "red", "✗")} ${failure.title}: ${failure.error}\n`);
		}
		return download.failed.length > 0 ? 1 : 0;
	}

	const key = `tapas-${listing.series.id}-${createHash("sha1").update(input.site.url).digest("hex").slice(0, 12)}`;
	const { file: state, resumed } = StateFile.open(join(dir, `${key}.json`), input.site.url);
	if (resumed) input.stdout(`\nCarrying on from the last run (${state.path}).\n`);
	input.stdout("\n");

	const notes = [
		`The downloaded series (${formatSize(folderSize(downloadDir))}) is in ${downloadDir}. Keep it as a copy, or delete it.`,
	];
	for (const failure of download.failed) {
		notes.push(`${paint(style, "red", "✗")} ${failure.title} (download): ${failure.error}`);
	}
	if (download.failed.length > 0) {
		notes.push(`Run the same command again to retry the episodes that didn't download.`);
	}
	const code = await runAndReport(plan, {
		input,
		key,
		dir,
		state,
		fetcher: new MediaFetcher(),
		comments: options.comments,
		notes,
	});
	return download.failed.length > 0 ? 1 : code;
}
