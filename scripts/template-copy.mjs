#!/usr/bin/env node
// Checks that the webcomic template works outside this workspace, as a copy
// made with `npm create astro@latest -- --template github:…/templates/webcomic`
// does: copies the template's tracked files to a temporary folder, installs
// them with npm, builds the site for Node and runs its smoke test there.
//
// The kit's own packages (emdash-comics and the CLI) are packed from the
// workspace and installed from those tarballs, so this checks what's about to
// be published, before it is; everything else comes from npm, as in a real
// copy. Run `pnpm build` first.
//
//   node scripts/template-copy.mjs          # the copy is deleted afterwards
//   node scripts/template-copy.mjs --keep   # keep it, to look around
import { execFileSync } from "node:child_process";
import {
	cpSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const template = "templates/webcomic";
const ownPackages = {
	"@matterandmotion/emdash-comics": "packages/comics",
	"@matterandmotion/emdash-webcomic-cli": "packages/webcomic-cli",
};
const keep = process.argv.includes("--keep");

function run(command, args, cwd, env = {}) {
	console.log(`$ ${command} ${args.join(" ")}  (in ${cwd})`);
	execFileSync(command, args, { cwd, stdio: "inherit", env: { ...process.env, ...env } });
}

const copy = mkdtempSync(join(tmpdir(), "webcomic-template-copy-"));
let ok = false;
try {
	// The files a template copy gets: what git tracks, nothing built or installed.
	const files = execFileSync("git", ["ls-files", "-z", template], { cwd: root, encoding: "utf8" })
		.split("\0")
		.filter(Boolean);
	for (const file of files) {
		const to = join(copy, relative(template, file));
		mkdirSync(dirname(to), { recursive: true });
		cpSync(join(root, file), to);
	}
	console.log(`Copied ${files.length} files to ${copy}`);

	// Pack the kit's own packages (pnpm rewrites their workspace: ranges).
	const packs = join(copy, ".packs");
	mkdirSync(packs);
	const pkgPath = join(copy, "package.json");
	const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
	pkg.overrides = {};
	for (const [name, dir] of Object.entries(ownPackages)) {
		const before = new Set(readdirSync(packs));
		run("pnpm", ["pack", "--pack-destination", packs], join(root, dir));
		const tarball = readdirSync(packs).find((f) => !before.has(f));
		if (!tarball) throw new Error(`pnpm pack made no tarball for ${name}`);
		const spec = `file:./.packs/${tarball}`;
		const field = pkg.dependencies?.[name] ? "dependencies" : "devDependencies";
		if (!pkg[field]?.[name]) throw new Error(`the template doesn't depend on ${name}`);
		pkg[field][name] = spec;
		// Every copy of the package in the tree (the CLI depends on comics) is the packed one.
		pkg.overrides[name] = `$${name}`;
	}
	writeFileSync(pkgPath, `${JSON.stringify(pkg, null, "\t")}\n`);

	run("npm", ["install", "--no-audit", "--no-fund"], copy);
	run("npm", ["run", "build"], copy, { EMDASH_DATA_DIR: ".smoke" });
	run("npm", ["run", "smoke"], copy);
	ok = true;
	console.log("The template copy installs, builds and passes its smoke test.");
} finally {
	if (keep) console.log(`Kept the copy at ${copy}`);
	else rmSync(copy, { recursive: true, force: true });
	if (!ok) process.exitCode = 1;
}
