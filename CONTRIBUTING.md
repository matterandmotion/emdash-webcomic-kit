# Contributing

Thanks for helping. The design is in [docs/architecture.md](docs/architecture.md). General-purpose features belong in [emdash-plugins](https://github.com/matterandmotion/emdash-plugins), so only webcomic-specific work goes here.

## Setup

You need Node 22.16 or newer and pnpm 11.

```
pnpm install
pnpm check      # lint, typecheck and tests
pnpm smoke      # build the template and check it end to end
pnpm --filter @matterandmotion/webcomic-template dev
```

## Demo comic

The demo comic's artwork is generated and dedicated to the public domain (CC0). To regenerate it, run `node examples/demo-comic/generate.mjs`.

## Changesets

Any change to a published package needs a changeset: run `pnpm changeset`.

## Formatting

Biome formats and lints TypeScript, JavaScript and JSON (tabs, double quotes, 100 columns). Markdown, Astro files and CSS are left as written.
