import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import type { WranglerConfig } from "./project.js";

/**
 * Direct database access, for the one thing the REST API can't do: the
 * composite navigation index. On Node the site's SQLite file is opened
 * directly; on Cloudflare the SQL goes through `wrangler d1 execute`.
 */
export interface Database {
	/** For messages, e.g. `SQLite file ./data.db`. */
	readonly description: string;
	hasIndex(name: string): Promise<boolean>;
	execute(sql: string): Promise<void>;
	/** Rows from a read-only statement. */
	query(sql: string): Promise<Array<Record<string, unknown>>>;
	/** Runs many statements, all or nothing where the database allows it. */
	executeBatch(statements: readonly string[]): Promise<void>;
}

type SqliteModule = typeof import("node:sqlite");

/** Loads `node:sqlite` without Node's "experimental feature" warning. */
async function loadSqlite(): Promise<SqliteModule> {
	const original = process.emitWarning;
	process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
		const text = typeof warning === "string" ? warning : warning.message;
		if (text.includes("SQLite")) return;
		return (original as (...args: unknown[]) => void).call(process, warning, ...rest);
	}) as typeof process.emitWarning;
	try {
		return await import("node:sqlite");
	} finally {
		process.emitWarning = original;
	}
}

export class SqliteDatabase implements Database {
	readonly description: string;

	constructor(readonly path: string) {
		this.description = `SQLite file ${path}`;
	}

	async #open() {
		const { DatabaseSync } = await loadSqlite();
		const db = new DatabaseSync(this.path);
		// The site may be running and writing at the same time.
		db.exec("PRAGMA busy_timeout = 5000");
		return db;
	}

	async hasIndex(name: string): Promise<boolean> {
		const db = await this.#open();
		try {
			const row = db
				.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?")
				.get(name);
			return row !== undefined;
		} finally {
			db.close();
		}
	}

	async execute(sql: string): Promise<void> {
		const db = await this.#open();
		try {
			db.exec(sql);
		} finally {
			db.close();
		}
	}

	async query(sql: string): Promise<Array<Record<string, unknown>>> {
		const db = await this.#open();
		try {
			return db.prepare(sql).all() as Array<Record<string, unknown>>;
		} finally {
			db.close();
		}
	}

	async executeBatch(statements: readonly string[]): Promise<void> {
		if (statements.length === 0) return;
		const db = await this.#open();
		try {
			db.exec("BEGIN");
			try {
				for (const statement of statements) db.exec(statement);
				db.exec("COMMIT");
			} catch (error) {
				db.exec("ROLLBACK");
				throw error;
			}
		} finally {
			db.close();
		}
	}
}

export type Runner = (
	command: string,
	args: string[],
	cwd: string,
) => Promise<{ code: number; stdout: string; stderr: string }>;

export const runCommand: Runner = (command, args, cwd) =>
	new Promise((resolvePromise, reject) => {
		const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (chunk: Buffer) => {
			stdout += chunk;
		});
		child.stderr.on("data", (chunk: Buffer) => {
			stderr += chunk;
		});
		child.on("error", reject);
		child.on("close", (code) => resolvePromise({ code: code ?? 1, stdout, stderr }));
	});

/** The message from a failed wrangler run; with `--json`, wrangler prints errors as JSON. */
function wranglerError(result: { stdout: string; stderr: string }): string {
	try {
		const parsed = JSON.parse(result.stdout) as { error?: { text?: unknown } };
		if (typeof parsed.error?.text === "string") return parsed.error.text;
	} catch {
		// Not JSON: fall back to the last lines of output.
	}
	const output = `${result.stderr}\n${result.stdout}`.trim();
	return output.split("\n").slice(-5).join("\n") || "no output";
}

/** A package's executable, as npm scripts would find it from `root`. */
export function findBin(root: string, name: string): string | null {
	let dir = resolve(root);
	while (true) {
		const bin = join(dir, "node_modules", ".bin", name);
		if (existsSync(bin)) return bin;
		const parent = dirname(dir);
		if (parent === dir) return null;
		dir = parent;
	}
}

/** A D1 database, through the project's wrangler. */
export class D1Database implements Database {
	readonly description: string;

	constructor(
		readonly root: string,
		readonly name: string,
		readonly remote: boolean,
		readonly run: Runner = runCommand,
	) {
		this.description = `D1 database ${name} (${remote ? "remote" : "local"}, through wrangler)`;
	}

	/** The wrangler command line for `sql`, to show the user. */
	command(sql: string): string[] {
		return [
			"wrangler",
			"d1",
			"execute",
			this.name,
			this.remote ? "--remote" : "--local",
			"--json",
			"--command",
			sql,
		];
	}

	async #execute(sql: string, file?: string): Promise<unknown> {
		const local = findBin(this.root, "wrangler");
		if (!local) {
			throw new Error("wrangler isn't installed in this project. Run `npm install -D wrangler`.");
		}
		const [, ...command] = this.command(sql);
		const args = file ? [...command.slice(0, -2), "--file", file, "--yes"] : command;
		const result = await this.run(local, args, this.root);
		if (result.code !== 0) {
			throw new Error(`wrangler d1 execute failed: ${wranglerError(result)}`);
		}
		try {
			return JSON.parse(result.stdout);
		} catch {
			throw new Error("wrangler d1 execute didn't return JSON");
		}
	}

	async hasIndex(name: string): Promise<boolean> {
		if (!/^[a-z0-9_]+$/i.test(name)) throw new Error(`Unexpected index name: ${name}`);
		const output = await this.#execute(
			`SELECT name FROM sqlite_master WHERE type = 'index' AND name = '${name}'`,
		);
		const results = Array.isArray(output) ? output : [output];
		return results.some(
			(entry) =>
				entry &&
				typeof entry === "object" &&
				Array.isArray((entry as { results?: unknown }).results) &&
				(entry as { results: unknown[] }).results.length > 0,
		);
	}

	async execute(sql: string): Promise<void> {
		await this.#execute(sql);
	}

	async query(sql: string): Promise<Array<Record<string, unknown>>> {
		const output = await this.#execute(sql);
		const first = (Array.isArray(output) ? output[0] : output) as { results?: unknown } | undefined;
		return Array.isArray(first?.results) ? (first.results as Array<Record<string, unknown>>) : [];
	}

	/** Through a SQL file, since a long batch won't fit on a command line. */
	async executeBatch(statements: readonly string[]): Promise<void> {
		if (statements.length === 0) return;
		const dir = mkdtempSync(join(tmpdir(), "emdash-webcomic-"));
		const file = join(dir, "batch.sql");
		try {
			writeFileSync(file, `${statements.map((statement) => `${statement};`).join("\n")}\n`);
			await this.#execute("", file);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}
}

export interface DatabaseOptions {
	/** `--database`: a SQLite file. */
	database?: string | undefined;
	/** `--d1`: a D1 database name. */
	d1?: string | undefined;
	/** `--local`: use wrangler's local D1 copy instead of the remote database. */
	local?: boolean | undefined;
}

/** Where a Node site keeps its SQLite file: `$EMDASH_DATA_DIR/data.db`, as in the template. */
export function defaultSqlitePath(root: string, env: NodeJS.ProcessEnv = process.env): string {
	const dataDir = env.EMDASH_DATA_DIR || ".";
	return resolve(root, dataDir, "data.db");
}

/**
 * Picks the database for the site:
 * - `--database` or `--d1` when given;
 * - for a local site, its SQLite file when it exists;
 * - for a remote site, the D1 database bound as `DB` in wrangler.jsonc, when
 *   it has a database_id.
 * Returns a reason instead when there's none to use.
 */
export function chooseDatabase(
	root: string,
	options: DatabaseOptions,
	site: { local: boolean },
	wrangler: WranglerConfig | null,
	env: NodeJS.ProcessEnv = process.env,
): Database | { reason: string } {
	if (options.database) {
		const path = isAbsolute(options.database) ? options.database : resolve(options.database);
		if (!existsSync(path)) return { reason: `There's no SQLite file at ${path}.` };
		return new SqliteDatabase(path);
	}
	if (options.d1) return new D1Database(root, options.d1, !options.local);
	if (site.local) {
		const path = defaultSqlitePath(root, env);
		if (existsSync(path)) return new SqliteDatabase(path);
		return {
			reason: `There's no SQLite file at ${path}. Pass --database, or --d1 for a Cloudflare site.`,
		};
	}
	const binding = wrangler?.d1.find((d1) => d1.binding === "DB") ?? wrangler?.d1[0];
	if (binding?.database_name && binding.database_id) {
		return new D1Database(root, binding.database_name, !options.local);
	}
	return {
		reason:
			"The site is remote and wrangler.jsonc has no D1 database with a database_id. Pass --d1 <name> for Cloudflare, or run this on the server with --database for Node.",
	};
}
