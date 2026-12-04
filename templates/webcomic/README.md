# Webcomic template

Starter site for a webcomic on EmDash CMS: the content model, a demo comic, and the comic reader, archive and admin tools from [`@matterandmotion/emdash-comics`](../../packages/comics/README.md), with reader accounts and early access for supporters. In the admin, the comic collections and the **Bulk upload** page share a **Comics** folder in the sidebar. The support page, the account page's membership and bookmark sections, and supporter feeds come next (see `docs/architecture.md`).

## Plugins

`astro.config.mjs` installs eight plugins, all in-process:

| Plugin | Gives the site |
|---|---|
| [`emdash-comics`](../../packages/comics/README.md) | The comic page editor, bulk upload, comic blocks and searchable transcripts |
| [`emdash-series`](https://github.com/matterandmotion/emdash-plugins/tree/main/packages/series) | Comic numbers, first/previous/next/latest links, and structured data naming each comic's series and number |
| [`emdash-notify`](https://github.com/matterandmotion/emdash-plugins/tree/main/packages/notify) | Email updates for new comics |
| [`emdash-engagement`](https://github.com/matterandmotion/emdash-plugins/tree/main/packages/engagement) | Likes and view counts on each comic |
| [`emdash-releases`](https://github.com/matterandmotion/emdash-plugins/tree/main/packages/releases) | Release schedules and hiatus per series, early access for supporters, and the release slots **Bulk upload** schedules into |
| [`emdash-payments`](https://github.com/matterandmotion/emdash-plugins/tree/main/packages/payments) | Supporter tiers (Stripe, Patreon, Ko-fi) and the check behind early access: does this reader hold the tier? |
| [`emdash-readers`](https://github.com/matterandmotion/emdash-plugins/tree/main/packages/readers) | Reader accounts: sign-in by emailed link, the `/sign-in` and `/account` pages, account export and deletion, and the reader guard in `src/middleware.ts` |
| [`emdash-bookmarks`](https://github.com/matterandmotion/emdash-plugins/tree/main/packages/bookmarks) | Readers' bookmarks, reading progress and follows (its buttons come with the next pages) |

`emdash-releases`, `emdash-payments`, `emdash-readers` and `emdash-bookmarks` aren't on npm yet: the template installs them from `vendor/` (see `docs/architecture.md` §7). `@emdash-cms/auth` is listed because `emdash-readers` needs it.

The feeds come from [`emdash-feeds`](https://github.com/matterandmotion/emdash-plugins/tree/main/packages/feeds), a library rather than a plugin. Run `pnpm migrate` once the site is up: it fills in the settings these plugins need (below).

## Pages

| Path | What it shows |
|---|---|
| `/` | The latest comic, the series list and recent news |
| `/<series>` | A series, with its posting schedule, a hiatus banner or a countdown to the next comic, its comics grouped by chapter, and links to follow it |
| `/<series>/<slug>` | One comic: pages, first/previous/next/latest, likes and views, transcript, notes and comments |
| `/comic/<slug>` | Redirects (301) to `/<series>/<slug>`. EmDash builds permalinks from this pattern. |
| `/archive` | Every series and comic |
| `/feed.xml` | RSS feed of new comics from every series, with each comic's thumbnail or first page |
| `/<series>/feed.xml` | RSS feed of one series |
| `/subscribe` | Email updates: every new comic, or one series (`?series=<slug>` preselects it) |
| `/subscribe/confirm`, `/subscribe/manage` | Where the links in those emails lead |
| `/sitemap.xml` | Canonical URLs (replaces EmDash's default sitemap) |
| `/early` | What supporters can read now. Signed-out visitors get a sign-in link; readers without the tier see how many comics are waiting, not which |
| `/early/<series>/<slug>` | A comic in early access, for readers who hold its tier. Others see when it comes out and a sign-in or support link, never its title or pages. After release it redirects to `/<series>/<slug>` |
| `/sign-in`, `/account`, `/sign-out`, `/account/delete` | Reader accounts (`emdash-readers`), in the site's layout (`src/layouts/Reader.astro`) |
| `/posts`, `/pages/<slug>`, `/rss.xml`, `/search` | News, pages, the news feed and search, from EmDash's blog template |

Every page advertises the comic and news feeds; series and comic pages add their series' feed.

**Series slugs.** Series live at `/<series>`, so a series can't take the name of one of the site's own top-level pages (`archive`, `early`, `feed.xml`, `subscribe`, …) or the reader pages (`account`, `sign-in`, `sign-out`). `pnpm migrate` lists them in `emdash-series`' **Reserved series slugs** setting, and the plugin refuses to publish a series that uses one. Run it again after adding a top-level page.

## Reader accounts and early access

Readers sign in at `/sign-in` with a link sent to their email address; the first link creates their account (an EmDash Subscriber). The header's account icon leads to `/account`, or to `/sign-in` when nobody is signed in. Sign-in needs the site's email, as for email updates below; on `astro dev` the links go to the terminal.

A comic gets early access when it's **scheduled** and its series has **Early access (days)**: `emdash-releases` opens it to supporters that many days before its release, and it stays out of every public page, feed and search until then. Supporters read it at `/early/<series>/<slug>`. Who is a supporter is up to `emdash-payments`: a reader holds a tier through a Stripe subscription, a Patreon or Ko-fi membership, and the series' **Early access tier** (the demo's The Lighthouse asks for `supporter`, seven days early) names the tier it needs.

**Your first tier.** Tiers live in `emdash-payments`, not in the content, so a fresh site has none, and nobody can read early until one exists. `pnpm migrate` creates every tier a series asks for (here `supporter`), with no price. Then give it a way in: connect Stripe or Patreon as the [payments README](https://github.com/matterandmotion/emdash-plugins/tree/main/packages/payments) explains, and add the tier's Stripe price or Patreon tier to it. `pnpm doctor` lists what's still missing.

**The reader guard.** Readers are EmDash users, and EmDash lets every user list the media library, images of unreleased comics included. `src/middleware.ts` calls `readerGuard()`, which keeps reader accounts out of the media API, MCP and the admin (pages still show published images). `pnpm doctor` fails if it's missing.

**Caching.** Public pages are cached (in memory on Node, Cloudflare's cache on Workers) for a few minutes; EmDash clears them when their content changes. Each one says so by calling `cachePublic()` from `src/lib/cache.ts`. Pages that differ per reader (`/early`, the reader pages, `/subscribe`) send `Cache-Control: private, no-store` and never call it: the cache keeps one copy per address for everyone, and only anonymous visits are stored. A cached page is the anonymous one, so signed-in readers see it too: keep personal touches off cached pages, or load them in the browser.

## Email updates

Readers subscribe at `/subscribe` and confirm by email; every email links to a page where they can unsubscribe. `pnpm migrate` has already set notify's **Collections** to `comics`. To send the emails, pick one:

- **The site's own email (SMTP)**, for a small list. Set up EmDash's email settings with your email provider's SMTP details (port 587 or 465), in the admin or with `EMAIL_SMTP_*` variables. Notify uses it when no Resend key is set. It sends about 10 to 20 emails a minute, and the emails have no one-click unsubscribe button in mail apps or automatic bounce handling.
- **[Resend](https://resend.com)**, for a larger list. Verify your sending domain and create an API key, then under **Plugins → Notify** enter the key and a from address on that domain. It sends up to 600 emails a minute, with one-click unsubscribe and bounce handling.

Either way, set `EMDASH_ENCRYPTION_KEY` first (a Worker secret on Cloudflare) if you save a password or API key in the admin: EmDash encrypts it with that key. Keep a copy with your backups.

Until one is set up, the form answers that email updates aren't set up yet.

**On Cloudflare, redeploy after saving the site's email settings.** Each running copy of the site reads which email provider to use when it starts, and saving the settings only updates the copy that handled the save, so until the others restart some requests still find no email set up. A redeploy restarts them all. Comics are sent by a task that runs every minute: on Cloudflare that's the cron trigger in `wrangler.jsonc`. The plugin's README covers bounces and its other settings.

## Old links

After `emdash-webcomic import`, old paths such as `/comic/2019/03/the-slug/` redirect through EmDash's redirects. WordPress also used query-string addresses (`/?p=123`, `/?comic=the-slug`), which EmDash's redirects can't match. The import adds those to `src/legacy-redirects.json`, and `src/middleware.ts` redirects them, after the reader guard. Commit the file and deploy after an import.

## Run it

```
pnpm install                                        # at the repo root
pnpm --filter @matterandmotion/webcomic-template dev
```

On a fresh database, open `/_emdash/admin` and run setup with **Include sample content** to load the demo comic.

## Setup checks

With the site running, `pnpm doctor` checks it's set up the way the kit expects (including the reader guard, sign-in email and early access's tiers), and `pnpm migrate` adds what's missing after you update the kit's packages: fields, taxonomies, plugin settings, supporter tiers early access names, and the index behind comic navigation. Both come from [`@matterandmotion/emdash-webcomic-cli`](../../packages/webcomic-cli/README.md); add `--url` and `--token` for a deployed site.

## Tests

- `pnpm smoke` (at the repo root) builds the site for Node and checks it on a fresh database, including early access for anonymous visitors, the reader guard with a reader's token, and which pages the route cache keeps.
- `pnpm leaks` (at the repo root, after `pnpm smoke`) runs the leak suite on that build: anonymous visitors, readers and supporters, with sessions and bearer tokens, must never see unpublished comics, posts or their images through any page, feed, sitemap, search, API, MCP or the route cache, while supporters read early access. See [`e2e/README.md`](../../e2e/README.md).
- `node e2e/early-access.mjs --start` (at the repo root) runs the dev server and goes through a reader's sign-up by email, the reader guard, early access refused and then granted, and the redirect at release.

## Builds

- **Node:** `pnpm build` (SQLite and local media).
- **Cloudflare Workers:** `pnpm build:cloudflare` (D1, R2, Worker Loader). Fill in `database_id` in `wrangler.jsonc` first, and add your site's address to `vars` as `EMDASH_SITE_URL` (for example `https://mycomic.example`): EmDash only resizes images when it knows the address while building, and `astro.config.mjs` reads it from there. To build against another wrangler config, one per deployment for example, set `WRANGLER_CONFIG` to its path.

Setup with **Include sample content** downloads the demo comic's images from this repository on GitHub, so the site needs internet access then. On Cloudflare they're stored in R2 like any upload.

## License

The template code started from EmDash's blog template, © 2026 Cloudflare Inc., MIT (see `LICENSE-emdash-template`). Our changes and the demo comic are MIT and CC0, © Matter & Motion.
