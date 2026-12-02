import { createHash } from "node:crypto";
import { createReadStream, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Database } from "../database.js";
import { paint, type Style } from "../output.js";
import { DEFAULT_KIT } from "../requirements.js";
import type { Site } from "../site.js";
import { explain } from "../state.js";
import { MediaFetcher } from "./media.js";
import { runImport } from "./run.js";
import { StateFile } from "./state.js";
import type { ImportPlan } from "./types.js";
import { planWordPress, WORDPRESS_SOURCES, type WordPressSourceId } from "./wordpress.js";
import { readWxrFile } from "./wxr.js";

/** `emdash-webcomic import wordpress <file>`. */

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
	let result: Awaited<ReturnType<typeof runImport>>;
	try {
		result = await runImport(plan, {
			site: input.site,
			fetcher,
			database: options.comments ? input.database : { reason: "--no-comments" },
			state,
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
	if (options.comments) {
		lines.push(
			result.comments.skipped
				? `  ${paint(style, "yellow", "!")} Comments left out: ${result.comments.skipped}`
				: `  ${plural(result.comments.imported, "comment")}`,
		);
	}
	lines.push(`  ${plural(result.redirects, "redirect")} from old addresses`);
	const mapEntries = Object.keys(result.redirectMap).length;
	if (mapEntries > 0) {
		mkdirSync(dir, { recursive: true });
		const mapPath = join(dir, `${key}-redirects.json`);
		writeFileSync(mapPath, `${JSON.stringify(result.redirectMap, null, "\t")}\n`);
		lines.push(`  Old query-string addresses (?p=…) and where they go: ${mapPath}`);
	}
	if (result.existing.length > 0) {
		lines.push(
			`  ${paint(style, "yellow", "!")} ${plural(result.existing.length, "comic")} skipped because the site already has that slug: ${result.existing.slice(0, 5).join(", ")}${result.existing.length > 5 ? ", …" : ""}`,
		);
	}
	for (const warning of result.warnings) lines.push(`  ${paint(style, "yellow", "!")} ${warning}`);
	for (const failure of result.failed) {
		lines.push(`  ${paint(style, "red", "✗")} ${failure.title}: ${failure.error}`);
	}
	if (result.failed.length > 0) {
		lines.push(
			"",
			`${plural(result.failed.length, "comic")} failed. Run the same command again to retry them.`,
		);
	}
	input.stdout(`${lines.join("\n")}\n`);
	return result.failed.length > 0 ? 1 : 0;
}
