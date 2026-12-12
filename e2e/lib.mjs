// Shared helpers for the end-to-end scripts that drive the webcomic template's
// dev server (`astro dev`). Dev-only routes, such as the dev bypass and the
// console email inbox, exist only there (EmDash 1.7.0).
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";

export const TEMPLATE = new URL("../templates/webcomic/", import.meta.url).pathname;

/** `--base http://…`, `--start`, `--port <n>`, `--keep` from argv. */
export function parseCli({ port = "5091", argv = process.argv.slice(2) } = {}) {
	const opts = { base: null, start: false, port, keep: false };
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--start") opts.start = true;
		else if (arg === "--keep") opts.keep = true;
		else if (arg === "--base") opts.base = argv[++i];
		else if (arg === "--port") opts.port = argv[++i];
	}
	opts.base ??= `http://127.0.0.1:${opts.port}`;
	return opts;
}

/**
 * Starts the template's dev server on a fresh database in `dataDir` (relative
 * to the template). `astro dev` rewrites emdash-env.d.ts; `stop()` puts it back.
 */
export async function startDevServer({ port, dataDir }) {
	const dir = new URL(`${dataDir}/`, `file://${TEMPLATE}`).pathname;
	rmSync(dir, { recursive: true, force: true });
	mkdirSync(dir, { recursive: true });
	const env = { ...process.env, EMDASH_DATA_DIR: dir };
	const child = spawn(
		"npx",
		["astro", "dev", "--port", String(port), "--host", "127.0.0.1", "--ignore-lock"],
		{ cwd: TEMPLATE, env, stdio: ["ignore", "pipe", "pipe"], detached: true },
	);
	let output = "";
	child.stdout.on("data", (chunk) => {
		output += chunk;
	});
	child.stderr.on("data", (chunk) => {
		output += chunk;
	});
	const base = `http://127.0.0.1:${port}`;
	await waitForServer(base, () => output);
	return {
		base,
		dataDir: dir,
		output: () => output,
		stop() {
			try {
				process.kill(-child.pid, "SIGTERM");
			} catch {}
			spawnSync("npx", ["astro", "dev", "stop"], { cwd: TEMPLATE, stdio: "ignore" });
			spawnSync("git", ["checkout", "--", "emdash-env.d.ts"], { cwd: TEMPLATE, stdio: "ignore" });
		},
	};
}

export async function waitForServer(base, output = () => "") {
	for (let i = 0; i < 180; i++) {
		try {
			await fetch(`${base}/`);
			return;
		} catch {
			await sleep(500);
		}
	}
	throw new Error(`dev server at ${base} did not start:\n${output()}`);
}

/** A cookie jar for one browser. */
export class Jar {
	#cookies = new Map();
	update(response) {
		for (const line of response.headers.getSetCookie?.() ?? []) {
			const [pair, ...attrs] = line.split(";");
			const at = pair.indexOf("=");
			const name = pair.slice(0, at).trim();
			const value = pair.slice(at + 1).trim();
			const expired = attrs.some((a) => /expires=thu, 01 jan 1970/i.test(a.trim()));
			if (expired || value === "deleted") this.#cookies.delete(name);
			else this.#cookies.set(name, value);
		}
	}
	get(name) {
		return this.#cookies.get(name) ?? null;
	}
	header() {
		return [...this.#cookies].map(([k, v]) => `${k}=${v}`).join("; ");
	}
}

/**
 * One HTTP request. `json` sends JSON, `form` a urlencoded form post (with the
 * site's Origin, as a browser would). Returns { status, headers, text, json, location }.
 */
export async function request(base, method, path, opts = {}) {
	const headers = { ...(opts.headers ?? {}) };
	if (opts.jar) {
		const cookie = opts.jar.header();
		if (cookie) headers.cookie = cookie;
	}
	if (opts.bearer) headers.authorization = `Bearer ${opts.bearer}`;
	let body;
	if (opts.json !== undefined) {
		headers["content-type"] = "application/json";
		body = JSON.stringify(opts.json);
	} else if (opts.form) {
		headers["content-type"] = "application/x-www-form-urlencoded";
		body = new URLSearchParams(opts.form).toString();
	}
	if (method !== "GET" && method !== "HEAD") headers.origin ??= base;
	if (opts.csrf) headers["x-emdash-request"] = "1";
	const response = await fetch(base + path, { method, headers, body, redirect: "manual" });
	opts.jar?.update(response);
	const text = await response.text();
	let json = null;
	try {
		json = JSON.parse(text);
	} catch {}
	return {
		status: response.status,
		headers: response.headers,
		text,
		json,
		location: response.headers.get("location"),
	};
}

/** Completes setup (with the template's seed) and returns an admin API token. Dev servers only. */
export async function devAdminToken(base) {
	const r = await request(base, "POST", "/_emdash/api/setup/dev-bypass?token=1", { csrf: true });
	const token = r.json?.data?.token;
	if (!token) throw new Error(`dev-bypass failed (${r.status}): ${r.text.slice(0, 300)}`);
	return token;
}

/** Emails captured by the dev console email provider. */
export async function devEmails(base, adminToken) {
	const r = await request(base, "GET", "/_emdash/api/dev/emails", { bearer: adminToken });
	return r.json?.data?.items ?? [];
}

export async function clearDevEmails(base, adminToken) {
	await request(base, "DELETE", "/_emdash/api/dev/emails", { bearer: adminToken });
}

/** `Cache-Control: private, no-store`. */
export function isNoStore(response) {
	const value = response.headers.get("cache-control") ?? "";
	return /private/.test(value) && /no-store/.test(value);
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A tiny check runner: prints each result and counts failures. */
export function checker() {
	let passed = 0;
	let failed = 0;
	const check = (label, ok, detail) => {
		if (ok) passed++;
		else failed++;
		console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
		if (!ok && detail !== undefined)
			console.log(`     ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
		return ok;
	};
	return { check, summary: () => ({ passed, failed }) };
}

/** A 1×1 PNG with a unique text chunk, so every upload has its own bytes. */
export function pngBytes(tag) {
	const base64 =
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
	const png = Buffer.from(base64, "base64");
	const text = Buffer.from(`Comment\0${tag}`, "latin1");
	const length = Buffer.alloc(4);
	length.writeUInt32BE(text.length);
	const type = Buffer.from("tEXt");
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(Buffer.concat([type, text])) >>> 0);
	const iend = png.length - 12;
	return Buffer.concat([png.subarray(0, iend), length, type, text, crc, png.subarray(iend)]);
}

function crc32(buffer) {
	let crc = 0xffffffff;
	for (const byte of buffer) {
		let c = (crc ^ byte) & 0xff;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		crc = (crc >>> 8) ^ c;
	}
	return crc ^ 0xffffffff;
}
