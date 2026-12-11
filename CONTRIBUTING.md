# Contributing

Thanks for helping. The design is in [docs/architecture.md](docs/architecture.md). General-purpose features belong in [emdash-plugins](https://github.com/matterandmotion/emdash-plugins), so only webcomic-specific work goes here.

## Setup

You need Node 22.16 or newer and pnpm 11.

```
pnpm install
pnpm check      # lint, typecheck and tests
pnpm smoke      # build the template and check it end to end
pnpm leaks      # the leak suite, on the build pnpm smoke made (e2e/README.md)
pnpm --filter @matterandmotion/webcomic-template dev
node e2e/early-access.mjs --start   # reader accounts and early access, on the dev server (not in CI)
```

`pnpm typecheck` also runs `astro check` on every `.astro` file: the template and the comics components (`tools/astro-check`). That check uses its own TypeScript 6, because Astro's checker can't use TypeScript 7 yet; everything else uses the workspace's TypeScript 7.

## Unreleased shared packages

Until some `emdash-plugins` packages are on npm, the template installs them from tarballs in `templates/webcomic/vendor/`. With an `emdash-plugins` checkout beside this one (or `EMDASH_PLUGINS_DIR` set to it, on its `main` branch), `pnpm vendor:plugins` rebuilds them and updates the lockfile; commit both. [docs/architecture.md](docs/architecture.md) §7 explains it and how it's undone after publishing.

## Demo comic

The demo comic's artwork is generated and dedicated to the public domain (CC0). To regenerate it, run `node examples/demo-comic/generate.mjs`.

## Changesets

Any change to a published package needs a changeset: run `pnpm changeset`.

## Formatting

Biome formats and lints TypeScript, JavaScript and JSON (tabs, double quotes, 100 columns). Markdown, Astro files and CSS are left as written.
