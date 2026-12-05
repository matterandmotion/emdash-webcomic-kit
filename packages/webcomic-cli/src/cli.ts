import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { connect, DEFAULT_URL, resolveConnection } from "./connection.js";
import { chooseDatabase } from "./database.js";
import { runDoctor } from "./doctor.js";
import { importTapas, importWordPress } from "./import/command.js";
import { applyMigrate, planMigrate } from "./migrate.js";
import { formatChecks, formatPlan, paint, type Style } from "./output.js";
import { describeChange } from "./plan.js";
import {
	findProjectRoot,
	installedVersion,
	readWranglerConfig,
	topLevelRoutes,
	type WranglerConfig,
} from "./project.js";
import { isLocalUrl } from "./site.js";
import { explain } from "./state.js";

const HELP = `emdash-webcomic: setup checks, migrations and imports for webcomic sites on EmDash

Usage
  emdash-webcomic doctor  [options]   Check the site is set up the way the kit expects
  emdash-webcomic migrate [options]   Add what the kit's packages need: fields,
                                      taxonomies, plugin settings and the
                                      navigation index. Never deletes anything.
  emdash-webcomic import wordpress <export.xml> [options]
                                      Bring comics over from a WordPress export
                                      (Comic Easel, ComicPost, Toocheke or
                                      Manga+Press), with their images, chapters,
                                      characters and comments
  emdash-webcomic import tapas <series address> --confirm-rights [options]
                                      Bring a Tapas series over (Tapas closes on
                                      31 March 2027): its free episodes, their
                                      images, notes, tags and comments. Downloads
                                      the series into your site's folder first.

Site
  -u, --url <url>        The site (default: EMDASH_URL, else ${DEFAULT_URL})
  -t, --token <token>    API token with the admin scope (default: EMDASH_TOKEN,
                         else your \`npx emdash login\`, else the dev bypass
                         on a local astro dev server)
  -H, --header <h>       Extra header "Name: Value", repeatable (also EMDASH_HEADERS)

Database (for the navigation index and imported comments)
  -d, --database <file>  The site's SQLite file (default for a local site:
                         $EMDASH_DATA_DIR/data.db)
      --d1 <name>        A D1 database, through wrangler (default for a remote
                         site: the D1 database bound as DB in wrangler.jsonc)
      --local            Use wrangler's local copy of the D1 database

Import
      --series <slug>    Series for comics the export doesn't put in one,
                         or for the Tapas series (default: from the export's
                         site title, or the Tapas series' title)
      --series-title <t> That series' title
      --source <name>    comic-easel, toocheke or manga-press (default: detected)
      --uploads <dir>    A copy of the old site's wp-content/uploads, read
                         instead of downloading each image
      --no-comments      Leave comments out
      --confirm-rights   tapas: confirm you created the series or have its
                         creator's permission to copy it

Other
      --dry-run          migrate, import: show what would happen, change nothing
  -y, --yes              migrate, import: go ahead without asking
      --json             doctor, migrate: print the result as JSON
  -h, --help             Show this help
  -v, --version          Show the version

Exit status: 0 when everything passed or was applied, 1 otherwise.
`;

export interface Io {
	stdout(text: string): void;
	stderr(text: string): void;
	/** Whether stdout and stdin are a terminal: enables colour and prompts. */
	interactive: boolean;
	prompt(question: string): Promise<string>;
	cwd: string;
	env: NodeJS.ProcessEnv;
	fetch?: typeof fetch;
	/** Waits between requests to Tapas; replaced in tests. */
	sleep?: (ms: number) => Promise<void>;
}

function version(): string {
	try {
		const manifest = new URL("../package.json", import.meta.url);
		return (JSON.parse(readFileSync(manifest, "utf8")) as { version: string }).version;
	} catch {
		return "unknown";
	}
}

export async function main(argv: readonly string[], io: Io): Promise<number> {
	let parsed: ReturnType<typeof parse>;
	try {
		parsed = parse(argv);
	} catch (error) {
		io.stderr(`${(error as Error).message}\n\n${HELP}`);
		return 1;
	}
	const { values, positionals } = parsed;
	if (values.version) {
		io.stdout(`${version()}\n`);
		return 0;
	}
	const command = positionals[0];
	if (values.help || !command || command === "help") {
		io.stdout(HELP);
		return command || values.help ? 0 : 1;
	}
	if (command !== "doctor" && command !== "migrate" && command !== "import") {
		io.stderr(`Unknown command: ${command}\n\n${HELP}`);
		return 1;
	}
	if (command === "import") {
		if ((positionals[1] !== "wordpress" && positionals[1] !== "tapas") || !positionals[2]) {
			io.stderr(
				"Usage: emdash-webcomic import wordpress <export.xml> [options]\n       emdash-webcomic import tapas <series address> --confirm-rights [options]\n",
			);
			return 1;
		}
		if (positionals.length > 3) {
			io.stderr(`Unexpected argument: ${positionals[3]}\n`);
			return 1;
		}
	} else if (positionals.length > 1) {
		io.stderr(`Unexpected argument: ${positionals[1]}\n`);
		return 1;
	}

	const style: Style = { color: io.interactive && !io.env.NO_COLOR && !values.json };
	const root = findProjectRoot(io.cwd);
	let connection: ReturnType<typeof resolveConnection>;
	try {
		connection = resolveConnection(
			{ url: values.url, token: values.token, header: values.header },
			{ env: io.env, projectRoot: root },
		);
	} catch (error) {
		io.stderr(`${(error as Error).message}\n`);
		return 1;
	}
	const site = connect(connection, io.fetch);
	const wranglerFile = root ? readWranglerConfig(root) : null;
	const wrangler: WranglerConfig | null =
		wranglerFile && !("unreadable" in wranglerFile) ? wranglerFile : null;
	const routes = root ? topLevelRoutes(root) : [];
	const database = chooseDatabase(
		root ?? io.cwd,
		{
			database: values.database ? resolve(io.cwd, values.database) : undefined,
			d1: values.d1,
			local: values.local,
		},
		{ local: isLocalUrl(connection.url) },
		wrangler,
		io.env,
	);

	if (command === "import" && positionals[1] === "tapas") {
		return importTapas({
			address: positionals[2] ?? "",
			workDir: root ?? io.cwd,
			routes,
			site,
			database,
			options: {
				series: values.series,
				seriesTitle: values["series-title"],
				comments: values.comments !== false,
				confirmRights: values["confirm-rights"] === true,
				dryRun: values["dry-run"] === true,
				yes: values.yes === true,
			},
			style,
			interactive: io.interactive,
			stdout: io.stdout,
			stderr: io.stderr,
			prompt: io.prompt,
			...(io.fetch ? { fetch: io.fetch } : {}),
			...(io.sleep ? { sleep: io.sleep } : {}),
		});
	}
	if (command === "import") {
		return importWordPress({
			file: resolve(io.cwd, positionals[2] ?? ""),
			workDir: root ?? io.cwd,
			routes,
			site,
			database,
			options: {
				series: values.series,
				seriesTitle: values["series-title"],
				source: values.source,
				uploads: values.uploads ? resolve(io.cwd, values.uploads) : undefined,
				comments: values.comments !== false,
				dryRun: values["dry-run"] === true,
				yes: values.yes === true,
			},
			style,
			interactive: io.interactive,
			stdout: io.stdout,
			stderr: io.stderr,
			prompt: io.prompt,
			...(io.fetch ? { fetch: io.fetch } : {}),
		});
	}

	if (command === "doctor") {
		const checks = await runDoctor({
			root,
			routes,
			wrangler: wranglerFile,
			emdashVersion: root ? installedVersion(root, "emdash") : null,
			connection,
			site,
			database,
			env: io.env,
		});
		io.stdout(
			values.json ? `${JSON.stringify({ checks }, null, 2)}\n` : `${formatChecks(checks, style)}\n`,
		);
		return checks.some((check) => check.status === "fail") ? 1 : 0;
	}

	let plan: Awaited<ReturnType<typeof planMigrate>>;
	try {
		plan = await planMigrate({ site, routes, database });
	} catch (error) {
		io.stderr(`${connection.url}: ${explain(error)}\n`);
		for (const note of connection.notes) io.stderr(`${note}\n`);
		return 1;
	}
	const hasConflicts = plan.conflicts.length > 0;

	if (values.json && (values["dry-run"] || plan.changes.length === 0)) {
		io.stdout(`${JSON.stringify({ plan }, null, 2)}\n`);
		return hasConflicts ? 1 : 0;
	}
	if (!values.json) io.stdout(`${formatPlan(plan, style)}\n`);
	if (plan.changes.length === 0 || values["dry-run"]) return hasConflicts ? 1 : 0;

	if (!values.yes) {
		if (!io.interactive || values.json) {
			io.stderr("\nPass --yes to make these changes, or --dry-run to only list them.\n");
			return 1;
		}
		const count = plan.changes.length;
		const answer = await io.prompt(
			`\nMake ${count === 1 ? "this change" : `these ${count} changes`} to ${plan.url}? [y/N] `,
		);
		if (!/^y(es)?$/i.test(answer.trim())) {
			io.stdout("Nothing changed.\n");
			return 1;
		}
	}

	if (!values.json) io.stdout("\n");
	const result = await applyMigrate(site, database, plan.changes, (change) => {
		if (!values.json) io.stdout(`${paint(style, "green", "✓")} ${describeChange(change)}\n`);
	});
	if (values.json) {
		io.stdout(`${JSON.stringify({ plan, result }, null, 2)}\n`);
	} else if (result.failed) {
		io.stdout(
			`${paint(style, "red", "✗")} ${describeChange(result.failed.change)}\n    ${result.failed.error}\n\n${result.applied} of ${plan.changes.length} changes made. Fix the problem and run migrate again; it picks up where it stopped.\n`,
		);
	} else {
		io.stdout(`\nDone: ${result.applied} ${result.applied === 1 ? "change" : "changes"} made.\n`);
	}
	return result.failed || hasConflicts ? 1 : 0;
}

function parse(argv: readonly string[]) {
	return parseArgs({
		args: [...argv],
		allowPositionals: true,
		allowNegative: true,
		strict: true,
		options: {
			url: { type: "string", short: "u" },
			token: { type: "string", short: "t" },
			header: { type: "string", short: "H", multiple: true },
			database: { type: "string", short: "d" },
			d1: { type: "string" },
			local: { type: "boolean" },
			"dry-run": { type: "boolean" },
			series: { type: "string" },
			"series-title": { type: "string" },
			source: { type: "string" },
			uploads: { type: "string" },
			comments: { type: "boolean" },
			"confirm-rights": { type: "boolean" },
			yes: { type: "boolean", short: "y" },
			json: { type: "boolean" },
			help: { type: "boolean", short: "h" },
			version: { type: "boolean", short: "v" },
		},
	});
}
