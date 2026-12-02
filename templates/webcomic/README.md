# Webcomic template

Starter site for a webcomic on EmDash CMS: the content model, a demo comic, and the comic reader, archive and admin tools from [`@matterandmotion/emdash-comics`](../../packages/comics/README.md). In the admin, the comic collections and the **Bulk upload** page share a **Comics** folder in the sidebar. Payments and reader accounts arrive in later phases (see `docs/architecture.md`).

## Pages

| Path | What it shows |
|---|---|
| `/` | The latest comic, the series list and recent news |
| `/<series>` | A series, with its comics grouped by chapter |
| `/<series>/<slug>` | One comic: pages, first/previous/next/latest, transcript, notes |
| `/comic/<slug>` | Redirects (301) to `/<series>/<slug>`. EmDash builds permalinks from this pattern. |
| `/archive` | Every series and comic |
| `/sitemap.xml` | Canonical URLs (replaces EmDash's default sitemap) |
| `/posts`, `/pages/<slug>`, `/rss.xml`, `/search` | News, pages, feed and search, from EmDash's blog template |

**Series slugs.** A series slug can't be one of the template's own top-level paths, such as `archive`, `posts`, `comic`, `early` or `search`. The full list is `RESERVED_SERIES_SLUGS` in `src/lib/comics.ts`.

## Run it

```
pnpm install                                        # at the repo root
pnpm --filter @matterandmotion/webcomic-template dev
```

On a fresh database, open `/_emdash/admin` and run setup with **Include sample content** to load the demo comic.

## Setup checks

With the site running, `pnpm doctor` checks it's set up the way the kit expects, and `pnpm migrate` adds what's missing after you update the kit's packages: fields, taxonomies, plugin settings and the index behind comic navigation. Both come from [`@matterandmotion/emdash-webcomic-cli`](../../packages/webcomic-cli/README.md); add `--url` and `--token` for a deployed site.

## Builds

- **Node:** `pnpm build` (SQLite and local media).
- **Cloudflare Workers:** `pnpm build:cloudflare` (D1, R2, Worker Loader). Fill in `database_id` in `wrangler.jsonc` first.

The demo comic's seed images are read from disk, so on Cloudflare they need to be served from a URL instead. That's tracked for phase 0.

## License

The template code started from EmDash's blog template, © 2026 Cloudflare Inc., MIT (see `LICENSE-emdash-template`). Our changes and the demo comic are MIT and CC0, © Matter & Motion.
