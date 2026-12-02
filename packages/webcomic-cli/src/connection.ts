import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isLocalUrl, Site } from "./site.js";

/**
 * Works out which site to talk to and how to sign in, the same way the
 * `emdash` CLI does, so a site you've signed in to with `npx emdash login`
 * works here too:
 *
 * 1. `--token`, then the `EMDASH_TOKEN` environment variable;
 * 2. the access token saved by `emdash login` (read only; this CLI never
 *    changes that file), while it's still valid;
 * 3. on a local dev server, EmDash's dev bypass.
 */

export const DEFAULT_URL = "http://localhost:4321";

export interface ConnectionArgs {
	url?: string | undefined;
	token?: string | undefined;
	header?: string[] | undefined;
}

export interface Connection {
	url: string;
	token?: string;
	headers: Record<string, string>;
	devBypass: boolean;
	/** Where the credentials came from. */
	source: "flag" | "env" | "login" | "dev-bypass" | "none";
	/** Things worth telling the user, such as an expired login. */
	notes: string[];
}

interface StoredLogin {
	accessToken?: unknown;
	expiresAt?: unknown;
	customHeaders?: unknown;
}

function parseHeaderLines(lines: readonly string[]): Record<string, string> {
	const headers: Record<string, string> = {};
	for (const line of lines) {
		const colon = line.indexOf(":");
		if (colon <= 0) continue;
		const name = line.slice(0, colon).trim();
		const value = line.slice(colon + 1).trim();
		if (name && value) headers[name] = value;
	}
	return headers;
}

/** The `emdash` CLI's credential file. */
export function loginStorePath(env: NodeJS.ProcessEnv = process.env): string {
	const base = env.XDG_CONFIG_HOME || join(homedir(), ".config");
	return join(base, "emdash", "auth.json");
}

/** The key `emdash login` saves a site under: the project folder for local sites, else the origin. */
function loginKey(url: string, projectRoot: string | null): string {
	const { origin } = new URL(url);
	return isLocalUrl(url) && projectRoot ? `path:${projectRoot}` : origin;
}

function readLogin(path: string, key: string): StoredLogin | null {
	try {
		const store = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
		const entry = store[key];
		return entry && typeof entry === "object" ? (entry as StoredLogin) : null;
	} catch {
		return null;
	}
}

export function resolveConnection(
	args: ConnectionArgs,
	options: {
		env?: NodeJS.ProcessEnv;
		projectRoot?: string | null;
		now?: Date;
	} = {},
): Connection {
	const env = options.env ?? process.env;
	const url = args.url || env.EMDASH_URL || DEFAULT_URL;
	try {
		new URL(url);
	} catch {
		throw new Error(`Not a valid site URL: ${url}`);
	}
	const notes: string[] = [];
	const login = readLogin(loginStorePath(env), loginKey(url, options.projectRoot ?? null));
	const storedHeaders =
		login?.customHeaders && typeof login.customHeaders === "object"
			? (login.customHeaders as Record<string, string>)
			: {};
	const headers = {
		...storedHeaders,
		...parseHeaderLines((env.EMDASH_HEADERS ?? "").split("\n")),
		...parseHeaderLines(args.header ?? []),
	};

	const base = { url, headers, notes };
	if (args.token) return { ...base, token: args.token, devBypass: false, source: "flag" };
	if (env.EMDASH_TOKEN)
		return { ...base, token: env.EMDASH_TOKEN, devBypass: false, source: "env" };

	if (login && typeof login.accessToken === "string") {
		const expires = typeof login.expiresAt === "string" ? new Date(login.expiresAt) : null;
		if (expires && expires > (options.now ?? new Date())) {
			return { ...base, token: login.accessToken, devBypass: false, source: "login" };
		}
		notes.push(
			`Your saved \`emdash login\` for ${url} has expired. Run \`npx emdash whoami --url ${url}\` to renew it, or pass --token.`,
		);
	}
	if (isLocalUrl(url)) return { ...base, devBypass: true, source: "dev-bypass" };
	return { ...base, devBypass: false, source: "none" };
}

export function connect(connection: Connection, fetchImpl?: typeof fetch): Site {
	return new Site({
		url: connection.url,
		token: connection.token,
		headers: connection.headers,
		devBypass: connection.devBypass,
		fetch: fetchImpl,
	});
}
