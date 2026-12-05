#!/usr/bin/env node
// Packs shared packages that aren't on npm yet from a local emdash-plugins
// checkout into templates/webcomic/vendor/. The template depends on each
// tarball with `file:./vendor/<scope>-<name>.tgz`, and the tarballs are
// committed, so CI and fresh clones install them like npm packages: one copy
// of `emdash`, and no links into another repository.
//
//   pnpm vendor:plugins              # build, pack, then `pnpm install`
//   pnpm vendor:plugins --no-build   # pack what's already built
//   pnpm vendor:plugins --no-install # leave the install to you
//
// Commit the tarballs, vendor/sources.json and pnpm-lock.yaml together.
// EMDASH_PLUGINS_DIR is the emdash-plugins checkout (default: ../emdash-plugins
// beside this repository); vendor from its `main` branch. Once a package is on
// npm, take it off the list below and depend on the npm version instead (see
// "Unreleased shared packages" in docs/architecture.md §7).
import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The packages to vendor, by npm name. Append; a later chunk adds more. */
const PACKAGES = [
	"@matterandmotion/emdash-releases",
	"@matterandmotion/emdash-payments",
	"@matterandmotion/emdash-readers",
	"@matterandmotion/emdash-bookmarks",
	// On npm as 0.2.0; vendored for supporter emails and the shared
	// account/export and account/purge answers (back to npm from 0.3.0).
	"@matterandmotion/emdash-notify",
];

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const vendorDir = join(root, "templates/webcomic/vendor");
const pluginsDir = resolve(root, process.env.EMDASH_PLUGINS_DIR ?? "../emdash-plugins");
const build = !process.argv.includes("--no-build");
const install = !process.argv.includes("--no-install");

/** `@scope/name` → `scope-name.tgz`: no version, so the `file:` specifiers never change. */
function tarballName(name) {
	return `${name.replace(/^@/, "").replace("/", "-")}.tgz`;
}

function run(command, args, cwd) {
	return execFileSync(command, args, {
		cwd,
		encoding: "utf8",
		stdio: ["ignore", "pipe", "inherit"],
	});
}

function git(args) {
	try {
		return run("git", args, pluginsDir).trim();
	} catch {
		return null;
	}
}

/** Each workspace package's folder in the plugins repository, by name. */
function packageDirs() {
	const dirs = new Map();
	const base = join(pluginsDir, "packages");
	for (const entry of readdirSync(base, { withFileTypes: true })) {
		const manifest = join(base, entry.name, "package.json");
		if (!entry.isDirectory() || !existsSync(manifest)) continue;
		dirs.set(JSON.parse(readFileSync(manifest, "utf8")).name, join(base, entry.name));
	}
	return dirs;
}

function main() {
	if (!existsSync(join(pluginsDir, "pnpm-workspace.yaml"))) {
		console.error(`No emdash-plugins checkout at ${pluginsDir}. Set EMDASH_PLUGINS_DIR.`);
		process.exit(1);
	}
	const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]);
	const commit = git(["rev-parse", "HEAD"]);
	const dirty = git(["status", "--porcelain", "--untracked-files=no"]);
	console.log(`emdash-plugins: ${pluginsDir} (${branch ?? "?"} at ${commit?.slice(0, 12) ?? "?"})`);
	if (branch !== "main") console.warn("  warning: not on main; vendor from main before committing");
	if (dirty) console.warn("  warning: the checkout has uncommitted changes");

	const dirs = packageDirs();
	const missing = PACKAGES.filter((name) => !dirs.has(name));
	if (missing.length > 0) {
		console.error(`Not in ${join(pluginsDir, "packages")}: ${missing.join(", ")}`);
		process.exit(1);
	}

	if (build) {
		// `<name>...` builds the package and the workspace packages it depends on.
		const filters = PACKAGES.flatMap((name) => ["--filter", `${name}...`]);
		run("pnpm", [...filters, "build"], pluginsDir);
	}

	mkdirSync(vendorDir, { recursive: true });
	const sources = {};
	for (const name of PACKAGES) {
		const dir = dirs.get(name);
		const { version } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
		const file = tarballName(name);
		const partial = join(vendorDir, `.${file}.partial`);
		rmSync(partial, { force: true });
		run("pnpm", ["pack", "--out", partial], dir);
		renameSync(partial, join(vendorDir, file));
		sources[name] = { file, version, commit, path: relative(pluginsDir, dir) };
		console.log(`  ${name}@${version} → ${relative(root, join(vendorDir, file))}`);
	}
	// Tarballs of packages taken off the list.
	const kept = new Set(Object.values(sources).map((source) => source.file));
	for (const file of readdirSync(vendorDir)) {
		if (file.endsWith(".tgz") && !kept.has(file)) {
			rmSync(join(vendorDir, file));
			console.log(`  removed ${file}`);
		}
	}
	writeFileSync(join(vendorDir, "sources.json"), `${JSON.stringify(sources, null, "\t")}\n`);

	if (!install) {
		console.log("Next: delete node_modules/<package> for each one, then run `pnpm install`.");
		return;
	}
	// pnpm keeps an installed `file:` package whose tarball changed under the
	// same name, so remove the installed copies first. The install records
	// each tarball's new checksum in the lockfile.
	for (const name of PACKAGES)
		rmSync(join(root, "node_modules", name), { recursive: true, force: true });
	execFileSync("pnpm", ["install", "--no-frozen-lockfile"], {
		cwd: root,
		stdio: ["ignore", "inherit", "inherit"],
		env: { ...process.env, CI: "true" },
	});
	console.log("Done. Commit templates/webcomic/vendor and pnpm-lock.yaml together.");
}

main();
