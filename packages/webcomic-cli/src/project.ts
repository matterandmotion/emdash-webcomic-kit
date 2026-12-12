import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, parse, resolve } from "node:path";

/** What the CLI reads from the site's project folder. */

const ASTRO_CONFIGS = [
	"astro.config.mjs",
	"astro.config.ts",
	"astro.config.mts",
	"astro.config.js",
];

/** The nearest folder at or above `from` with an Astro config, or null. */
export function findProjectRoot(from: string): string | null {
	let dir = resolve(from);
	while (true) {
		if (ASTRO_CONFIGS.some((name) => existsSync(join(dir, name)))) return dir;
		const parent = dirname(dir);
		if (parent === dir) return null;
		dir = parent;
	}
}

/** The installed version of a package, as Node would resolve it from `root`. */
export function installedVersion(root: string, name: string): string | null {
	let dir = resolve(root);
	while (true) {
		const manifest = join(dir, "node_modules", name, "package.json");
		if (existsSync(manifest)) {
			try {
				const { version } = JSON.parse(readFileSync(manifest, "utf8")) as { version?: unknown };
				return typeof version === "string" ? version : null;
			} catch {
				return null;
			}
		}
		const parent = dirname(dir);
		if (parent === dir) return null;
		dir = parent;
	}
}

/** Compares dotted versions numerically, ignoring pre-release tags. */
export function compareVersions(a: string, b: string): number {
	const parts = (version: string) =>
		(version.split("-")[0] ?? "").split(".").map((part) => Number.parseInt(part, 10) || 0);
	const left = parts(a);
	const right = parts(b);
	for (let i = 0; i < Math.max(left.length, right.length); i++) {
		const diff = (left[i] ?? 0) - (right[i] ?? 0);
		if (diff !== 0) return Math.sign(diff);
	}
	return 0;
}

/**
 * Strips comments and trailing commas from JSONC, leaving strings alone, so
 * `JSON.parse` can read `wrangler.jsonc`.
 */
export function stripJsonComments(text: string): string {
	let out = "";
	let inString = false;
	for (let i = 0; i < text.length; i++) {
		const char = text[i];
		const next = text[i + 1];
		if (inString) {
			out += char;
			if (char === "\\") {
				out += next ?? "";
				i++;
			} else if (char === '"') {
				inString = false;
			}
			continue;
		}
		if (char === '"') {
			inString = true;
			out += char;
		} else if (char === "/" && next === "/") {
			while (i < text.length && text[i] !== "\n") i++;
			out += "\n";
		} else if (char === "/" && next === "*") {
			i += 2;
			while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
			i++;
		} else {
			out += char;
		}
	}
	// Trailing commas, outside strings: a comma followed only by whitespace and a closing bracket.
	let result = "";
	inString = false;
	for (let i = 0; i < out.length; i++) {
		const char = out[i];
		if (inString) {
			result += char;
			if (char === "\\") {
				result += out[i + 1] ?? "";
				i++;
			} else if (char === '"') {
				inString = false;
			}
			continue;
		}
		if (char === '"') inString = true;
		if (char === ",") {
			let j = i + 1;
			while (j < out.length && /\s/.test(out[j] ?? "")) j++;
			if (out[j] === "}" || out[j] === "]") continue;
		}
		result += char;
	}
	return result;
}

export interface WranglerConfig {
	path: string;
	d1: Array<{ binding: string; database_name?: string; database_id?: string }>;
	r2: Array<{ binding: string; bucket_name?: string }>;
	vars: Record<string, unknown>;
	crons: string[];
	workerLoaders: Array<{ binding: string }>;
}

/**
 * Reads `wrangler.jsonc` or `wrangler.json`. Returns null when there's none,
 * and `{ unreadable }` for a `wrangler.toml` or a file that doesn't parse.
 */
export function readWranglerConfig(root: string): WranglerConfig | { unreadable: string } | null {
	for (const name of ["wrangler.jsonc", "wrangler.json"]) {
		const path = join(root, name);
		if (!existsSync(path)) continue;
		try {
			const raw = JSON.parse(stripJsonComments(readFileSync(path, "utf8"))) as Record<
				string,
				unknown
			>;
			const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);
			const triggers = (raw.triggers ?? {}) as { crons?: unknown };
			return {
				path,
				d1: list(raw.d1_databases),
				r2: list(raw.r2_buckets),
				vars: raw.vars && typeof raw.vars === "object" ? (raw.vars as Record<string, unknown>) : {},
				crons: list<string>(triggers.crons).filter((cron) => typeof cron === "string"),
				workerLoaders: list(raw.worker_loaders),
			};
		} catch (error) {
			return { unreadable: `${name} doesn't parse: ${(error as Error).message}` };
		}
	}
	if (existsSync(join(root, "wrangler.toml"))) {
		return { unreadable: "wrangler.toml isn't read by this CLI; use wrangler.jsonc" };
	}
	return null;
}

/** File extensions Astro turns into pages or endpoints. */
const PAGE_EXTENSIONS = new Set([".astro", ".md", ".mdx", ".html", ".ts", ".js", ".mjs"]);

/**
 * Top-level paths the site itself serves: everything directly under
 * `src/pages` and `public`, plus EmDash's `_emdash`. A series slug can't take
 * one, because series live at `/<series>`.
 */
export function topLevelRoutes(root: string): string[] {
	const routes = new Set<string>(["_emdash"]);
	const pages = join(root, "src", "pages");
	if (existsSync(pages)) {
		for (const entry of readdirSync(pages)) {
			if (entry.startsWith("[") || entry.startsWith("_") || entry.startsWith(".")) continue;
			const isDir = statSync(join(pages, entry)).isDirectory();
			const { name, ext } = parse(entry);
			if (isDir) routes.add(entry);
			else if (PAGE_EXTENSIONS.has(ext) && name !== "index") routes.add(name);
		}
	}
	const publicDir = join(root, "public");
	if (existsSync(publicDir)) {
		for (const entry of readdirSync(publicDir)) {
			if (!entry.startsWith(".")) routes.add(entry);
		}
	}
	return [...routes].map((route) => route.toLowerCase()).sort();
}

/** Whether the project's package.json lists `name` as a dependency of any kind. */
export function projectDependsOn(root: string, name: string): boolean {
	try {
		const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as Record<
			string,
			unknown
		>;
		return ["dependencies", "devDependencies", "optionalDependencies"].some((key) => {
			const deps = manifest[key];
			return Boolean(deps && typeof deps === "object" && name in deps);
		});
	} catch {
		return false;
	}
}

const MIDDLEWARE_FILES = [
	"src/middleware.ts",
	"src/middleware.mts",
	"src/middleware.js",
	"src/middleware.mjs",
	"src/middleware/index.ts",
	"src/middleware/index.js",
];

/** The site's Astro middleware (`src/middleware.*`), or null when it has none. */
export function readMiddleware(root: string): { path: string; source: string } | null {
	for (const name of MIDDLEWARE_FILES) {
		const path = join(root, name);
		if (existsSync(path)) return { path, source: readFileSync(path, "utf8") };
	}
	return null;
}

/** JavaScript or TypeScript without its comments (strings and templates kept as they are). */
export function stripCodeComments(source: string): string {
	let out = "";
	let quote: string | null = null;
	for (let i = 0; i < source.length; i++) {
		const char = source[i] as string;
		const next = source[i + 1];
		if (quote) {
			out += char;
			if (char === "\\") {
				out += next ?? "";
				i++;
			} else if (char === quote) {
				quote = null;
			}
			continue;
		}
		if (char === '"' || char === "'" || char === "`") {
			quote = char;
			out += char;
		} else if (char === "/" && next === "/") {
			while (i < source.length && source[i] !== "\n") i++;
			out += "\n";
		} else if (char === "/" && next === "*") {
			i += 2;
			while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) i++;
			i++;
		} else {
			out += char;
		}
	}
	return out;
}

/**
 * Whether middleware source imports `readerGuard` from emdash-readers and
 * calls it. Comments don't count.
 */
export function callsReaderGuard(source: string, readersPackage: string): boolean {
	const code = stripCodeComments(source);
	const escaped = readersPackage.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
	const imported = new RegExp(
		`import\\s*\\{[^}]*\\breaderGuard\\b[^}]*\\}\\s*from\\s*["']${escaped}/middleware["']`,
	).test(code);
	return imported && /\breaderGuard\s*\(/.test(code);
}

/** The site's Astro config (`astro.config.*`), or null when it has none. */
export function readAstroConfig(root: string): { path: string; source: string } | null {
	for (const name of ASTRO_CONFIGS) {
		const path = join(root, name);
		if (existsSync(path)) return { path, source: readFileSync(path, "utf8") };
	}
	return null;
}

/**
 * The plugin IDs in an Astro config's `purgeTargets: [...]` (emdash-readers),
 * in order, or null when it has no such list written out as strings.
 * Comments don't count.
 */
export function readPurgeTargets(source: string): string[] | null {
	const match = /\bpurgeTargets\s*:\s*\[([^\]]*)\]/.exec(stripCodeComments(source));
	if (!match) return null;
	return [...(match[1] ?? "").matchAll(/["'`]([^"'`]+)["'`]/g)].map((item) => item[1] as string);
}

/** Whether an Astro config sets EmDash's `trustedProxyHeaders`. Comments don't count. */
export function setsTrustedProxyHeaders(source: string): boolean {
	return /\btrustedProxyHeaders\s*:/.test(stripCodeComments(source));
}
