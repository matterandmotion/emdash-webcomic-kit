# Architecture plan

**Status:** v0.3, phase 2 built on the `phase2` branch · **Date:** 2026-12-05 · **Targets:** EmDash ≥ 1.6.0 (phase 2's reader accounts: ≥ 1.7.0)

`emdash-webcomic-kit` is a complete webcomic site for [EmDash CMS](https://github.com/emdash-cms/emdash). This repo holds three things:
- a starter template;
- `emdash-comics`, which provides the comic admin tools and the reader components;
- `emdash-webcomic-cli`, which handles setup checks, migrations and imports.

Everything that isn't comic-specific comes from **[`emdash-plugins`](https://github.com/matterandmotion/emdash-plugins)**, as published npm packages. That covers series, release schedules and early access, payments, reader accounts, bookmarks, notifications, likes and views, and feeds.

This document covers the webcomic layer. The shared layer is described in the [`emdash-plugins` architecture](https://github.com/matterandmotion/emdash-plugins/blob/main/docs/architecture.md):
- platform facts (P1–P25, and those found in phase 2);
- design principles;
- the shared packages;
- the identity and payments design.

Decision IDs (D…) are shared between both documents.

---

## 1. Goals and non-goals

**Goals**
- **A complete webcomic site.** At minimum, everything Toocheke offers in its free and Premium editions. On top of that, features other tools have proven:
  - reader accounts with reading history;
  - read-through analytics;
  - community transcripts;
  - release-buffer alerts;
  - content-warning taxonomies;
  - anti-AI defaults.
- **Fully open source (MIT).** No paid tiers.
- **Easy to move in and out.** Importers for every legacy webcomic tool, and JSON export for everything.
- **Cloudflare first, Node too.** Cloudflare Workers Paid (D1 + R2) is the primary target. Self-hosted Node (SQLite) is also supported. Workers Free is best-effort only (D3).

**Non-goals**
- **No generic features in this repo.** Any feature that would be useful outside webcomics belongs in `emdash-plugins`, not here.
- **No hosting service.** Not a hosting platform, discovery network or multi-tenant service.

---

## 2. How the kit is put together

```mermaid
flowchart TB
  subgraph WK["emdash-webcomic-kit (this repo)"]
    subgraph TPL["templates/webcomic — composition root"]
      seed["seed.json<br/>serial + release profiles + comic extension"]
      mw["src/middleware.ts<br/>readerGuard() · legacy redirects"]
      pages["pages & endpoints<br/>reader, early access, archives, feeds, account, support"]
    end
    comics["emdash-comics<br/>native: admin widgets, bulk upload,<br/>PT blocks, reader components"]
    cli["emdash-webcomic-cli<br/>doctor · migrate · import"]
  end

  subgraph EP["emdash-plugins (published npm packages)"]
    shared["series · releases · payments · readers · bookmarks<br/>notify · engagement · feeds · plugin-toolkit"]
  end

  core[("EmDash core")]
  TPL --> comics
  TPL --> EP
  comics --> EP
  cli --> EP
  comics --> core
  EP --> core
```

**How the pieces relate**
- **The template is the composition root** (D4).
  - It owns the content model.
  - It wires every package.
  - It renders every page.
  - It makes the in-process calls that combine plugins, such as payments access checks and the releases gated read path.
- **Dependencies point one way: the kit depends on `emdash-plugins`, never the reverse.** `emdash-comics` uses `emdash-plugin-toolkit`. The CLI uses the toolkit's migration engine.
- **`emdash-comics` talks to other plugins only through the editor's browser.** Its admin pages call shared plugins' private routes with the admin session. For example, the bulk uploader reserves publishing slots in `emdash-releases`.

---

## 3. Packages in this repo

### 3.1 `emdash-comics` (native plugin + `/astro`)

**Purpose.** Everything comic-specific that needs React admin UI or Astro rendering. It has no storage of its own.

**Status (phase 1, steps 1 to 3 of 3, built):** the transcript hook, both Portable Text blocks, and the reader components (`ComicReader` with stack, vertical and paged layouts and right-to-left reading, `ComicNav` with keys and swipes, `Transcript`, `ArchiveGrid`, `ChapterList`, `CastGrid`, `ContentWarnings`, `AgeGate`), with GIF pages served untransformed. The template uses them, and its smoke test checks a GIF page, next-comic links and both blocks. Step 2 is built too: the comic pages widget (multi-upload, client-side slicing of strips taller than 4000 px into equal segments, reorder, per-page alt text, hover text and transcript) and series and chapter pickers, checked in a real admin session (an 800×6000 strip became two 800×3000 pages). Step 3 is built too: the bulk upload page, with plain scheduling (no `emdash-releases` slots or early access yet; those come in phase 2). It groups files by image, file name or folder, numbers comics after the series' highest, schedules on a cadence in the site's timezone (past dates are published backdated), skips comics that exist (recognised by image fingerprints stored on each page, then by slug), and flags slugs held by trashed comics. Batches are recorded in plugin storage for 30 days, for undo to the trash and an optional delete for good from any browser; what has become of a batch's comics is read from the content. It reads the comic collection and fields from the admin manifest rather than from plugin options. Checked in a real admin session: create with two backdated and two scheduled comics, undo, delete for good, and re-create; then a re-run with titles from the series and number, which recognised the comics it had made by their images. See the [package README](../packages/comics/README.md).

**Phase 2 (kit branch `phase2`):** with `emdash-releases` installed, the bulk upload page reserves the series' next release slots (`slots/reserve`, held for an hour), shows each comic's release and early-access time before anything is created, schedules each comic at its slot, and lets unused slots go (`slots/release`) on cancel and at the end of the upload. It doesn't write `early_access_at`: `emdash-releases` sets it in `content:afterSchedule` from the series' early-access days, and a value written by the page would count as an editor's, so a reschedule wouldn't recompute it. Without the plugin, it schedules as in phase 1.

**Admin (React)**
- **Comic pages widget** for the `pages` repeater:
  - multi-file drag-and-drop;
  - client-side slicing of tall images into segments of at most 4000 px (D15);
  - reordering;
  - per-page alt text, transcript and hover text;
  - optional desktop and mobile variants.
- **Series and chapter pickers** for the indexed `series` and `chapter` fields.
- **Bulk upload page.** Turns many images into many comic entries. It:
  - reserves slots in `emdash-releases`;
  - creates the entries and schedules them at their slots (`emdash-series` numbers them, and `emdash-releases` sets `early_access_at`);
  - supports backdating, skips duplicates, and can undo a whole batch.
- **Portable Text blocks.** A comic embed and a character card, each with an Astro renderer.

**Hook.** In `content:beforeSave`, it copies transcripts from `pages` into a searchable plain-text `transcript_text` field, because raw repeater JSON makes poor search snippets.

**`/astro` components**
- `<ComicReader mode="paged | webtoon | manga">`: right-to-left reading, two-page spreads, zoom and fullscreen.
- `<ComicNav>`: keyboard, swipe and click-to-next.
- `<ArchiveGrid>`, `<ChapterList>`, `<CastGrid>`, `<Transcript>`, `<ContentWarnings>`.
- `<AgeGate>`: client-side and soft, the same model as Toocheke.
- Next-page preloading.
- **Animated pages.** Animated GIFs are served untransformed, because Cloudflare's `IMAGES` binding flattens them to one frame (V3). The reader detects GIF pages and skips `srcset` for them.

### 3.2 `emdash-webcomic-cli` (Node CLI)

**Status (phase 1, steps 1 to 3 of 3, built):** `doctor`, `migrate`, `import wordpress` and `import tapas`. `doctor` and `migrate` read the requirements from the packages' profiles (`emdash-comics/profile` and `emdash-series/profile`, merged with the toolkit), so a package update brings its own migration. The template's seed passes them with no changes (a unit test checks this). Checked against a local dev site: `migrate` restored a deleted field, a taxonomy's link to comics and a field's search flag, and created the navigation index; a second run found nothing to do. The D1 path was checked with wrangler's local mode. `import wordpress` was checked the same way with a Comic Easel and a Toocheke export: the comics rendered, a 9000 px strip became three 3000 px pages, comments came through EmDash's comment API threaded and moderated, an old date-based permalink redirected, and a second run created nothing. `import tapas` was checked against public Tapas pages (December 2026), and end to end against a local site with a made-up series standing in for Tapas. See the [package README](../packages/webcomic-cli/README.md).

**Signing in.** The same order as the `emdash` CLI: `--token` or `EMDASH_TOKEN` (an API token with the admin scope), then a still-valid `emdash login` (read only), then the dev bypass on a local `astro dev` server.

**`doctor`.** Read-only checks:
- the project: EmDash 1.6.0 or later;
- the Cloudflare config: D1 and R2 bindings, a cron trigger, `EMDASH_SITE_URL`;
- the kit's plugins on the running site;
- the content model, taxonomies and plugin settings, which are the changes `migrate` would make;
- series slugs that clash with the site's own top-level pages;
- the navigation index.

**Phase 2 (kit branch `phase2`, built):** `doctor` fails when the project depends on `emdash-readers` and `src/middleware.ts` doesn't import and call `readerGuard()` (comments don't count), checks that the readers sign-in provider is registered (`/auth/mode`) and that the site can send email (`settings/email`), and has an "Early access" check: releases, payments and readers installed together, every tier a series' early access asks for (`early_access_tier` on a series with early-access days, or releases' `defaultTier`) exists in payments (`tiers/list`), and payments' own setup problems (`overview`; it never reads a key). `migrate` adds the pages plugins serve (`account`, `sign-in`, `sign-out` with readers; `early` with releases) to the reserved series slugs, fills releases' `seriesCollection`, and, on a site with no tiers yet, creates the missing ones through payments' `tiers/save` (no price, ranked 1, 2, … alphabetically; the creator adds a Stripe price or Patreon tier afterwards). Once payments has tiers it leaves new ones for the creator to add and rank, because a reader's best tier opens everything ranked at or below it (a new tier at rank 1 would open its comics to every existing rank-1 supporter, D36); `doctor` keeps warning about them. `doctor` also warns when `purgeTargets` lists `mm-payments` before another target ("Account deletion"), and, for a site that isn't local and doesn't answer through Cloudflare, when neither `astro.config` nor doctor's own environment sets trusted proxy headers ("Sign-in limits": a Node server then can't tell readers' networks apart); its navigation-index check notes that the index blocks deleting the fields it covers ([EmDash upgrades](emdash-upgrades.md) §2). Doctor's reads are GETs plus payments' read-only admin routes `tiers/list` and `overview` (both `POST`, as plugin routes are).

**`migrate`.** Lists the changes and asks before making them (`--dry-run`, `--yes`). It never deletes, renames or retypes; a field of the wrong type is reported for a person to fix. It:
- adds the collections, fields and taxonomies, and the indexed and searchable flags, that newer package versions need, through the schema and taxonomy REST APIs, using the toolkit's migration engine;
- fills plugin settings left at their defaults through the plugin settings REST API, and adds the site's top-level paths (from `src/pages` and `public`) to `emdash-series`' reserved slugs;
- creates the composite `(series, number, id)` navigation index on `comics` with plain SQL (`wrangler d1 execute` on Cloudflare, `node:sqlite` on Node), because EmDash's single-field indexes can't serve navigation queries (P13). When it can't reach the database, it prints the SQL to run by hand.

**`import <source>`.** Every import is resumable, has a dry run, and writes a redirect map. Supported sources:

| Source type | Tools covered |
|---|---|
| WordPress export (WXR) | Comic Easel, ComicPress, ComicPost, Toocheke, Manga+Press |
| SQL dump | Webcomic, ComicControl, Grawlix |
| Crawler (with a rights confirmation) | Tapas, Webtoon Canvas, ComicFury |
| Folder | Rarebit, Hugo and Jekyll comic sites |

**How `import wordpress` works (built).**
- **Reading the export.** It reads the WXR file itself, streaming. EmDash's own WXR parser leaves out comments, attachment order and term meta, which comic plugins rely on.
- **Where the images are.** It finds the images where each plugin keeps them (research: webcomic tooling inventory §5):
  - Comic Easel and ComicPost: the featured image, or every attachment in `menu_order` when the gallery option is on.
  - Toocheke: `<img>` tags in the content. Resized copies are traced back to their originals.
  - Manga+Press: the featured image.
- **Where everything else goes.** Series, chapters (a nested chapter's parent becomes its `part`), characters, locations, tags, content warnings, hover text, transcripts and notes map onto the content contract. Comics are numbered by date after the series' highest existing number.
- **Images.** It downloads them, or reads a local copy of `wp-content/uploads`. It slices strips taller than 4000 px with `sharp` (optional) into the same equal segments as the comic pages widget. It uploads them through the media API, and every page keeps its file's `sourceHash`.
- **Comments.** EmDash has no REST route for importing comments; its own WordPress importer inserts rows into `_emdash_comments` from inside the site. The CLI writes the same rows, through SQLite or `wrangler d1 execute --file`. It checks the table's columns first, threads replies onto their conversation's root as core does, and gives each comment a ULID derived from the import and the comment, so re-runs insert nothing twice. Without database access, comments are left out with a note. Comments go in while their comics are still drafts, and the comics are published afterwards. Direct writes don't clear EmDash's object or route caches, so writing first means no cached page or comment list can predate them. The template's smoke test writes a comment this way and reads it back through EmDash's comment API, so an EmDash update that changes the table fails CI before it reaches anyone. If EmDash adds an API for importing comments, the CLI should switch to it. [EmDash upgrades](emdash-upgrades.md) lists what to check on each update.
- **Redirects.** Old paths become 301s through the redirects API, except `/comic/<slug>`, which the template already redirects. Query-string addresses (`?p=`, `?comic=`) go into a JSON map for the template's middleware.
- **Resuming.** Progress is saved after every step in `.emdash-webcomic/imports/<source+site hash>.json`. A failed comic is reported and retried on the next run. Slugs the site already has, live or trashed, are skipped.

**How `import tapas` works (built).** Tapas closes on 31 March 2027 and has no export, so the importer reads what its web app reads (worked out from public series in December 2026; Toocheke's GPL importer was a cross-check):
- **The series page** (`/series/<name>`) has the series' ID, title, description and cover, and renders episode 1.
- **The episode list** comes from `/series/<id>/episodes?sort=OLDEST`, as JSON: number (`scene`), title, exact publish date, thumbnail, whether it's free, mature or scheduled, and comment count.
- **Episode pages** have the panels (signed CDN links that expire after an hour), the creator's note and the tags.
- **Comments and replies** come from `/comment/<episode>` and `/comment/<episode>/<id>/replies`: HTML in JSON, dated by day.
- **Rules.** It only asks for pages `robots.txt` allows (`/series/`, `/episode/`, not `/rss/`), spaces requests a second apart, waits out 429/503/403 with `Retry-After` (45 s otherwise), and gives up after five pauses for one request.
- **Two steps.** Step one downloads the series into `.emdash-webcomic/imports/tapas-<id>/`, fetching each episode's panels as soon as its page loads. Step two plans the import from that folder and runs it through the same runner as `import wordpress`. The download resumes per episode and doubles as the creator's own copy.
- **Rights.** `--confirm-rights` is required (or a yes to the same question), as in Toocheke.
- **What stays behind:** paid, Wait Until Free, early-access, mature and future episodes, with the count in the summary. Episodes keep Tapas's numbers, so gaps can be filled later.

**Why it's a CLI (D13).** Parsing exports and downloading thousands of images doesn't fit in 50 ms isolates. The CLI uses `sharp` for slicing and writes through the REST API with an API token.

### 3.3 `templates/webcomic` (starter template)

**Status:** phase 1 is on `main`, installed from npm. Phase 2 (reader accounts, early access, support and membership, supporter emails) is built on the kit branch `phase2`, which installs `emdash-releases`, `emdash-payments`, `emdash-readers`, `emdash-bookmarks` and `emdash-notify`'s unreleased supporter emails from vendored tarballs until they're on npm (§7). The [template README](../templates/webcomic/README.md) is the setup guide for a site owner.

**Plugins.** `astro.config.mjs` installs every plugin in-process (D6): `emdash-comics`, `emdash-series`, `emdash-notify` (plus its `supporterEmails()` task plugin), `emdash-engagement`, `emdash-releases`, `emdash-payments`, `emdash-bookmarks` and `emdash-readers`, whose `readers({ layout: "./src/layouts/Reader.astro", purgeTargets: ["mm-bookmarks", "mm-notify", "mm-payments"] })` gives the settings plugin, the sign-in provider and the integration. Payments goes last in `purgeTargets`: deletion stops at the first target that fails, and payments' purge cancels Stripe subscriptions, which can't be undone. Payments is installed with no keys; the creator adds them in the admin. Feeds are built with the `emdash-feeds` library.

**`src/middleware.ts`.** `sequence(readerGuard(), legacy redirects)`:
- `readerGuard()` from `emdash-readers` keeps reader accounts out of the media API, MCP and the admin. `doctor` fails without it; the smoke test checks it with a reader's bearer token and the e2e script with a reader's session.
- Legacy redirects that core can't handle, such as WordPress `?comic=` and `?p=` query URLs, read from `src/legacy-redirects.json`, which `import` fills in.

**Seed.** The seed merges the **serial** and **release** profiles from `emdash-plugins` with the **comic extension** (§4) and the site's own fields, and includes a `posts` collection for news. The demo's series The Lighthouse has a release schedule and asks for seven days of early access at the `supporter` tier. Tiers live in payments' storage, which a seed can't write, so a fresh site gets its first tiers from `migrate` (§3.2) and their Stripe price or Patreon tier from the creator.

**Pages**

| Path | As built |
|---|---|
| `/` | The latest comic, the series list, recent news and a "Continue reading" list. One layout; the layout choices below aren't built. |
| `/<series>`, `/<series>/<slug>` | Series and comic pages (D18): navigation through the `emdash-series` helpers, structured data (`ComicIssue` in a `ComicSeries` once `migrate` sets the profile), likes and views, comments, bookmark and follow buttons, and on series pages the release status from `getReleaseStatus()` (schedule, hiatus banner or a countdown, localised in the browser by `LocalTimes.astro`) with a link to `/early` when the series has early-access days. A comic under the wrong series redirects to the right one. |
| `/comic/<slug>` | 301 to `/<series>/<slug>`. EmDash's URL patterns only support `{slug}`, `{id}` and date tokens, so the `comics` collection's pattern is `/comic/{slug}`, and admin "View" links and previews work through the redirect. A published comic's ID works too (302), for "continue reading" links, which only know the ID. |
| `/early`, `/early/<series>/<slug>` | Early access (§5.2): always `private, no-store`, `noindex`. |
| `/archive` | Every series and comic. Public listings show **no early-access teasers** (D20). Calendar and per-chapter archives aren't built. |
| `/support` | Tiers with payments' `SupportButton` (monthly or yearly; Stripe's billing portal for a reader paying through Stripe; nothing to buy for a tier held through Patreon, Ko-fi or by hand), `TipJar` and `BuyButton` once Stripe is set up, `SupportLinks` to the creator's Patreon and Ko-fi pages (payments' `patreonPageUrl` and `kofiPageUrl` settings), and the supporter wall. Guest checkout follows payments' settings: the buttons show the Turnstile widget with `TURNSTILE_SITE_KEY` from `src/lib/support.ts`, and ask visitors to sign in when payments needs Turnstile and the template has no site key. `private, no-store`; the footer links to it. |
| `/account` | The template's own page on readers' `AccountShell` (the readers integration then skips its own): continue reading, bookmarks (paged, with remove buttons) and follows from `emdash-bookmarks`' server helpers; payments' `Memberships`, `LinkedEmails` and `PrivateFeed` (supporters only; others see what it's for); the display name; "Your data" (export and deletion) and sign-out. It thanks the reader on payments' return address (`?support=thanks`). `private, no-store`; anonymous visitors get a 303 to `/sign-in?next=%2Faccount`. |
| `/account/emails/confirm` | Payments' `EmailConfirm` in the reader layout. |
| `/sign-in`, `/sign-out`, `/account/name`, `/account/export`, `/account/delete`, `/account/deleted` | Injected by `emdash-readers`, rendered in `src/layouts/Reader.astro` (noindex), styled through the `--readers-*` properties from the design tokens. |
| `/subscribe`, `/subscribe/confirm`, `/subscribe/manage` | Email updates (`emdash-notify`). |
| `/posts`, `/pages/<slug>`, `/category/<slug>`, `/tag/<slug>`, `/search` | News, pages and search, from EmDash's blog template. |
| Not built yet | Home layout choices (latest page plus news, a series grid), cast, character and comic-tag pages, `robots.txt` with an AI-crawler policy, admin white-labelling. |

Series slugs can't take top-level route names (`early`, `feed.xml`, `account`, `sign-in`, `support`, `archive`, `_emdash`, …): `migrate` writes the site's own top-level paths and the pages plugins add to `emdash-series`' reserved slugs, and the plugin refuses to publish a series that uses one.

**Endpoints**
- `/feed.xml`, `/<series>/feed.xml` and the news feed `/rss.xml`, built with `emdash-feeds`.
- `/feed/supporters.xml?token=…`, a supporter's private feed: `verifyFeedToken()` (checked live), then `listEarlyAccess(…, { canRead: access.canRead })`'s `open` entries as RSS items linking to `/early/<series>/<slug>`, dated by when they opened to supporters (`openAt`). `private, no-store`, `noindex`, no referrer, and the same `404` for every bad token or lapsed membership.
- `/sitemap.xml`, with canonical URLs; it replaces EmDash's default sitemap. For big archives it should page through comics or switch to a sitemap index: one 5,000-comic sitemap took 200–379 ms CPU on Workers (V8).

**Reading features.** Comic pages have **Bookmark** and **Follow series** buttons and record progress (scroll position); series pages a follow button and a "Continue reading" line; the home page a "Continue reading" list. The HTML is the same for everyone (buttons unpressed): `src/scripts/reading.ts` calls `emdash-bookmarks`' `initBookmarks()` once per page and reads the reader's places in the browser (`progress/get`, `progress/list`, or the browser's guest data). Guest data merges into the account on the first signed-in page load; `/account` reloads once after a merge so its lists show it.

**Comments.** Comments and the comment form are shared with news posts (`Discussion.astro`). Cached pages are the anonymous render, so signed-in readers get EmDash's form with name and email fields there; the browser fills in who they comment as. A reader without a display name gets readers' prompt (a link to `/account`'s **Display name** section that comes back to `#comments`) instead of a form EmDash would refuse; a page rendered for that reader (uncached) shows the prompt from the server.

**Supporter-only comments** (off by default). Payments' `supporterCommentCollections` (`comics`) turns them on, and its `comment:beforeCreate` hook is the real check. `src/lib/comments.ts` reads the rule with payments' `getCommentRule()` (the hook's own rule, nothing about the reader, so cached pages may carry it), and in the browser `Discussion.astro` shows supporters and staff the form, other readers a support link and visitors a sign-in link (`/_emdash/api/auth/me`, then payments' `access/me` ranks, through `/astro/ui`'s `callRoute`). Cached comic pages catch up with a changed setting within about five minutes.

**Supporter emails.** `supporterEmails({ earlyPath: "/early/{series}/{slug}" })` from `@matterandmotion/emdash-notify/supporters`: the `mm-supporter-emails` plugin runs notify's task on EmDash's cron every five minutes, one code path on Node and Cloudflare (no Worker Cron Trigger of its own as well; notify's README says to use one or the other). The links need the site's address (`EMDASH_SITE_URL`); `doctor` warns without one. A local `wrangler dev` of the Cloudflare build ran the task from the scheduled handler (`/cdn-cgi/handler/scheduled`).

**Header.** An account icon links to `/account` for everyone (signed-out visitors land on `/sign-in`), so cached pages stay right. The admin link shows only for staff (Contributor and up), since the guard keeps readers out of the admin.

**Route caching.** `cache: { provider }` in `astro.config.mjs` (`memoryCache()` on Node, `cacheCloudflare()` on Workers) and no `routeRules`, because a pattern such as `/[series]` also matches `/account` and `/early` (D33). Public pages call `cachePublic(Astro, "entry" | "listing" | "feed")` from `src/lib/cache.ts` (entries 300 s + 1 h stale-while-revalidate, listings 60 s + 10 min, feeds and the sitemap 300 s + 1 h) next to the cache hints of their queries, whose tags let EmDash clear them on content changes. Personal pages send `private, no-store` and never call it.

**Wiring**
- `astro.config` has Cloudflare and Node variants and installs the shared plugins in-process (D6).
- EmDash needs the site's address **when the site is built**: without it, it emits plain `<img>` tags with no transforms or `srcset` on Cloudflare (V3). A Worker var alone isn't enough, because the Cloudflare adapter loads `vars` after EmDash has read the address. So `astro.config` reads `EMDASH_SITE_URL` from the environment, else from the wrangler config's `vars` (with wrangler's `unstable_readConfig`, as the adapter does), and passes it to EmDash as `siteUrl`. `WRANGLER_CONFIG` picks another wrangler config, one per deployment. On Node, the template passes no `siteUrl`: EmDash reads `EMDASH_SITE_URL` from the server's environment at run time, so set it when starting the server (production setup on Node refuses to run without it). Links in emails use it, supporter emails' included. Checked on a Workers deploy: images got `srcset` and resized WebP, and GIF pages stayed untouched.
- On Node behind a proxy, `EMDASH_TRUSTED_PROXY_HEADERS` tells EmDash which header carries the visitor's address; without it every per-network limit (readers' sign-in emails, payments' guest checkouts, EmDash's comments) stops working. `doctor`'s "Sign-in limits" check warns about it.
- The worker entry (`src/worker.ts`) exports `EmDashWorker` (P21).

**Tests**
- **`pnpm smoke`** builds the Node site and checks it on a fresh database. A built site has no dev bypass and no email (P24), so it writes an administrator and a reader with API tokens straight into the database and schedules a canary comic through the REST API, so EmDash's and the plugins' own code runs. It covers early access (one locked page for every address a reader can't open, the redirect after release, including crafted series segments such as `%2F` and `%5C`), the reader guard, which pages the route cache keeps (`X-Astro-Cache: HIT` the second time, or never), the bookmark buttons, the account page signed in (lists, export, deletion, sign-out), `/support` with and without a tier, the membership sections, the email confirmation page, the private feed (tokens, rotation, revocation, `404`s), supporter-only comments on and off, the display-name prompt, the product button with and without Turnstile, the Patreon and Ko-fi links, and the supporter-email task's route.
- **`pnpm leaks`** (`e2e/leak-suite.mjs`, in CI after the smoke test) is the leak suite from `emdash-plugins` (shared `e2e/leak-probe.mjs` and `e2e/leak-lib.mjs`) on the template's Node build: comics in early access, not yet open, members-only and draft, a scheduled and a draft post, and an unpublished edit of a published comic, each with canaries. Anonymous visitors, a Subscriber and a supporter (sessions and device-flow bearer tokens) each get 0 leaks in about 390 probes; the route cache never serves a supporter's render to anonymous visitors; the supporter's own feed must answer; and comments on comics are refused to visitors and Subscribers once the supporter-only rule is on. A remote mode runs it against the Cloudflare demo ([`e2e/README.md`](../e2e/README.md)).
- **`node e2e/early-access.mjs --start`** (by hand, not in CI) drives `astro dev`: sign-up through the console email, the guard, anonymous and non-supporter refusals without leaks, a supporter grant written into payments' storage, reading the comic, and the redirect at release.

**Design.** Tokens, light and dark themes, accessible defaults. Payments' components are styled from the design tokens (`src/styles/payments.css`), readers' through `--readers-*`.

**Distribution.** `npm create astro@latest -- --template github:matterandmotion/emdash-webcomic-kit/templates/webcomic`. (The template's `workspace:*` dependencies on `emdash-comics` and the CLI don't install in a plain copy yet; the vendored tarballs travel with it.)

---

## 4. Content contract

The template's seed is built from three parts:

| Part | Source | Covers |
|---|---|---|
| Serial profile | `emdash-series` | `series` and `chapters` collections; installment fields `series`, `chapter`, `number` |
| Release profile | `emdash-releases` | series `early_access_days`, `early_access_tier`, `release_schedule`, `on_hiatus`, `hiatus_until`, `hiatus_note`; installment fields `early_access_at`, `access_tier`, `members_only` |
| Comic extension | this repo, below | — |

### 4.1 Comic extension

**`comics` collection** (an installment collection with both profiles applied):

| Field | Type | Notes |
|---|---|---|
| `pages` | repeater: `image`, `alt` (string), `transcript` (text), `hovertext` (string) | One item per page or segment. Edited with the comic pages widget. |
| `transcript_text` | text, searchable | Copied from `pages` on save. |
| `thumbnail` | image | Optional. Falls back to the first page. |
| `notes` | Portable Text | The creator's notes below the page. |
| `buy_print_url`, `buy_original_url` | string (URL) | Toocheke Premium parity. |

**Series fields:** reading direction (ltr / rtl / vertical), rating, credits (repeater). The serial profile supplies the series state as `series_status`; EmDash reserves the field name `status`.

**Contract v0 (phase 0).** `templates/webcomic/seed/seed.json` contains this model, a demo comic and two news posts. The demo comic is two series, three chapters, seven comics (one a two-segment vertical episode) and three cast members, with generated CC0 art in `examples/demo-comic`.

**Taxonomies (flat):** `characters`, `locations`, `tags`, `content_warnings`.

**`cast` collection:** name, slug, portrait, bio, series, first appearance. Joined by slug to the `characters` taxonomy.

### 4.2 Why this shape

- **Comic pages use a repeater with a native editor widget.** EmDash has no gallery field, and plugins can't add custom field types.
- **Transcripts are copied into a plain-text field.** Search snippets then show readable text instead of repeater JSON.
- **Series and chapters follow the profiles.** They're collections plus indexed string fields (D11), so both plugins and template queries can filter on them.

### 4.3 Migrations

`emdash-webcomic-cli migrate` applies the requirements declared by every installed package, both shared and comic. It runs through the toolkit's migration engine and never deletes or renames anything automatically.

A few things work around missing EmDash APIs: comments written straight to the database, and the composite navigation index. [EmDash upgrades](emdash-upgrades.md) lists them and what to check before merging an EmDash update.

---

## 5. Flows

### 5.1 Publishing comic pages

```mermaid
sequenceDiagram
  actor Editor
  participant Admin as Admin UI (emdash-comics)
  participant Rel as emdash-releases
  participant Core as EmDash core
  participant Series as emdash-series
  participant Notify as emdash-notify

  Editor->>Admin: drop 12 images, pick series
  Admin->>Rel: POST slots/reserve {count: 12} (admin session, CAS per slot, held 1 h)
  Admin->>Core: create entries (REST), then schedule each at its slot
  Core->>Series: content:beforeSave → assign number (updateIf counter)
  Core->>Rel: content:afterSchedule → set early_access_at from the series' days
  Admin->>Rel: POST slots/release (unused slots)
  Note over Core: at the scheduled time core publishes (on-time since 1.6)
  Core->>Notify: content:afterPublish → CAS <collection>:<id> → queue
  Notify->>Notify: cron drains the queue (Resend, or the site's own email)
```

### 5.2 Early access in the template

The template follows the shared model ([emdash-plugins §7.1](https://github.com/matterandmotion/emdash-plugins/blob/main/docs/architecture.md#71-early-access-and-supporter-only-content)):

- **Scheduled until release.** An early-access comic stays *scheduled* until its public release, and a members-only comic stays a draft, so neither shows up in public listings, feeds, search, the sitemap or `nav`. Public archives show nothing about the comic until release (D20).
- **The `/early/[series]/[slug]` route** calls `getEarlyEntry` (`emdash-releases`) with `canRead: tierCheck(Astro)` (`emdash-payments`), so releases' hub route answers first and payments' `access/check` runs only when the window is open. Every answer, redirects and errors included, is `private, no-store` and `noindex`.
- **At release**, core publishes the comic at its scheduled time. The comic then appears at `/[series]/[slug]`, and the `/early/...` URL redirects there.

The route's answers (D34):
- **open**: the comic with `<ComicReader>` and `<Transcript>`, and an "Early access · public on …" banner, only under the comic's own series;
- **locked** (`200`): everything else a reader can't open: early access not started, a tier they don't hold, not signed in, a comic asked for under another series, an unknown slug, a comic never in early access. One page for all of them, with nothing about the comic (no title, series, tier or dates) and no reads of the series or tiers: payments' `Locked` panel under the page's own heading, with a link to `/support` and, signed out, a sign-in link with `next` back to the page. `getEarlyEntry()` answers `locked` for all of these, so a guessed slug can't confirm that an unpublished comic exists;
- **released**: a `302` to the comic's public page under its own series (read from the published comic, else releases' `url` when it's a path on this site), never to the address's series segment, which anyone can type (`/early/%2Fevil.example/<slug>` once redirected to `//evil.example/<slug>`); `comicPath()` encodes both parts;
- **unavailable** (`503`): releases couldn't be reached.

Readers without access never see the comic's title, pages, transcript or notes (the smoke test, the e2e script and the leak suite check for canary strings and the image's storage key). `/early` lists what the signed-in reader can open (`listEarlyAccess`' `open` items); readers without the tier see how many comics are waiting, and signed-out visitors see neither. Supporters also get an email when a comic opens to them (§3.3, "Supporter emails") and can follow early access in a private feed.

### 5.3 Migrating a comic

```
npx @matterandmotion/emdash-webcomic-cli import tapas https://tapas.io/series/<name> \
  --url https://mycomic.example --token $EMDASH_TOKEN --confirm-rights
```

The import runs these steps, saving progress after each one so it can resume:
1. Download the series: the episode list, then each episode's panels, thumbnail, note, tags and comments, into the site's folder (Tapas only; a WordPress import reads its export instead).
2. Fetch or read each image, and slice anything taller than 4000 px.
3. Upload the media.
4. Create entries as drafts, in order, with explicit numbers, giving each page the fingerprint of its original file (`sourceHash`, as `emdash-comics` does), so a later bulk upload recognises the images. `emdash-series` bumps its counter to match.
5. Write comments where the source has them, before anything is published (see [EmDash upgrades](emdash-upgrades.md) for why).
6. Publish, backdated, or schedule.
7. Add redirects for old paths on the creator's own domain, and write the address maps: query-string URLs for the template's middleware, and old Tapas addresses with their new paths.

`notify` skips old entries, so an import never sends a mass email. Staging mode keeps a half-imported site out of search engines.

---

## 6. Toocheke feature coverage

| Toocheke feature | Where it lives |
|---|---|
| Comic post type, series, chapters, characters, tags | content contract + `emdash-series` |
| Navigation (first/prev/next/latest/random, keyboard, swipe) | `emdash-series/astro` + `<ComicNav>` |
| Archive and homepage layouts | template + `emdash-comics/astro` |
| Desktop/mobile images, second language | `pages` repeater variants + EmDash per-field i18n |
| Transcripts, alt text | contract + comic pages widget + `transcript_text` search |
| Age verification, content warnings | `<AgeGate>` + `content_warnings` taxonomy |
| Likes, analytics, comic of the day | `emdash-engagement` + template |
| Bulk upload with auto-schedule | `emdash-comics` bulk page + `emdash-releases` slots |
| Importers (Comic Easel, Webcomic, Tapas, Webtoons) | `emdash-webcomic-cli` |
| Bluesky auto-post | `emdash-syndicate` (phase 3) |
| Image optimisation (AVIF/WebP) | EmDash core images |
| Manga reader (RTL, spreads, zoom) | `<ComicReader mode="manga">` |
| Email notifications (Premium) | `emdash-notify` |
| Patreon paywall, early access (Premium) | `emdash-payments` + `emdash-releases` |
| Buy print / original links (Premium) | contract link fields; `emdash-storefront` later |
| Image protection | `<ComicReader>` deterrents, `readerGuard()`, `emdash-protected-media` (later) |
| Continue reading | `emdash-bookmarks` |

---

## 7. Repository layout, tooling and cross-repo workflow

```
emdash-webcomic-kit/
├─ packages/
│  ├─ comics/             @matterandmotion/emdash-comics
│  └─ webcomic-cli/       @matterandmotion/emdash-webcomic-cli
├─ templates/
│  └─ webcomic/           starter template (seed, pages, middleware, config)
├─ examples/demo-comic/   CC0 sample comic for tests and the demo site
├─ tools/astro-check/     astro check for every .astro file, with its own TypeScript 6 (not published)
├─ e2e/                   leak suite and early-access script against the template (Node scripts)
├─ docs/                  architecture.md, guides
├─ .changeset/
└─ .github/workflows/
```

**Tooling.** The same as `emdash-plugins`:
- pnpm, TypeScript (strict), Node ≥ 22.16;
- `tsc` for builds (both packages here are native or Node code, so there is no plugin-cli bundle);
- `astro check` (`@astrojs/check` in `tools/astro-check`, run by `pnpm typecheck`) for the template and the comics components, with TypeScript 6 installed for that check alone, because Astro's language server can't use TypeScript 7 yet. It builds `emdash-comics` first, since the template's config imports it;
- vitest for tests, plus Node scripts against the template (`scripts/smoke*.mjs`, `e2e/`);
- changesets for releases (`.github/workflows/release.yml`: a "Version packages" pull request, then trusted publishing with provenance).

**Working with `emdash-plugins`**
- **Dependencies.** The kit depends on **published** `@matterandmotion/emdash-*` versions. Renovate opens PRs when new versions come out.
- **Testing unreleased changes.** `emdash-plugins` pull requests publish **preview builds** (pkg.pr.new) that a kit branch can install to check a shared change before release. A CI job that does this on manual dispatch isn't built; phase 2 used vendored tarballs instead (below).
- **Local development.** Check out both repos side by side in the same folder; `pnpm vendor:plugins` packs local `emdash-plugins` builds into the template (below). A fresh clone of `main` always builds against published versions.
- **Unreleased shared packages (phase 2).** Kit work that needs a shared package that isn't on npm yet lives on the long-lived kit branch `phase2`, and the template installs that package from a tarball in `templates/webcomic/vendor/`, with a `file:./vendor/<scope>-<name>.tgz` dependency. `pnpm vendor:plugins` (`scripts/vendor-plugins.mjs`) builds the packages listed in the script in an `emdash-plugins` checkout (`EMDASH_PLUGINS_DIR`, default `../emdash-plugins`; use its `main`), packs them with `pnpm pack` under names without a version, records the source commit in `vendor/sources.json`, and runs `pnpm install` so the lockfile gets the new checksums. Commit the tarballs and the lockfile together, so CI and fresh clones work. A tarball installs like an npm package, so the site still has one copy of `emdash`. `pnpm create astro --template` copies `vendor/` along with the template, and the `file:` paths stay valid in the copy. The CLI also lists the vendored `emdash-releases` as a dev dependency, for the test that keeps its copy of the release profile in step (`test/releases.test.ts`). `emdash-notify` is on npm (0.2.0) but vendored as well, for its unreleased supporter emails and the shared `account/export`/`account/purge` answers (0.3.0, the next release): once 0.3.0 is out, take it off `PACKAGES` and go back to npm `^0.3.0` as below.

  **After a package is published:** take it off `PACKAGES` in the script, run it again (which deletes the tarball and rewrites `sources.json`), point the template's dependency (and the CLI's dev dependency, for `emdash-releases`) at the npm version, and run `pnpm install`. For `emdash-releases`, the CLI can then depend on it and import `releaseProfile()`, as it does `serialProfile()`, and drop `src/releases.ts`. When the list is empty, delete the script, the `vendor:plugins` script and `vendor/`, then merge `phase2` into `main`.

**CI** (`.github/workflows/ci.yml`, on pushes to `main` and on pull requests; the `phase2` branch gets CI only through a pull request)
1. Lint, typecheck (`astro check` included) and unit tests.
2. The template's **smoke test** on its Node build, with every plugin in-process (`pnpm smoke`).
3. The template **leak suite**, the same checks as in `emdash-plugins`, against the same build (`pnpm leaks`).

Not built yet: a sandboxed (workerd) run of the template, and a Cloudflare preview (on demand or nightly, once an account token is configured).

---

## 8. Roadmap

The phases are ordered by dependency rather than by calendar. One date shapes the order: **Tapas closes on 31 March 2027**. That puts the importer and a usable reader site first. Shared packages ship from `emdash-plugins` in the same phases.

| Phase | This repo | From `emdash-plugins` | Done when |
|---|---|---|---|
| **0. Foundations** | Repo, CI, a bare template on Node and Workers Paid, `readerGuard()` wiring, the demo comic, the template leak-suite harness, V3 | Toolkit, fixture site, preview releases, spikes | The template deploys on both targets and content contract v0 is frozen |
| **1. Read comics** (Toocheke free parity). **Done, 4 December 2026.** | `emdash-comics` (widgets, components, bulk upload with plain scheduling), template pages, CLI `doctor`/`migrate`/`import` (WXR + Tapas, with comments) | `emdash-series`, `emdash-feeds`, `emdash-notify`, `emdash-engagement` | The template runs on Cloudflare with the demo comic, and email updates reach subscribers |
| **2. Support the creator** (Premium parity). **Built on `phase2`, 5 December 2026**; waits for the shared packages' first npm release and the Stripe, Patreon and Cloudflare checks. | Early-access route and pages, support and account pages, bulk upload with slots and early access | `emdash-readers`, `emdash-bookmarks`, `emdash-releases`, `emdash-payments` | Early access works end to end with Stripe and Patreon on Cloudflare, and the leak suite passes |
| **3. Reach and polish** | More importers (Webcomic, Webtoon, ComicFury, Manga+Press, ComicControl, Grawlix), accessibility audit, template i18n | `emdash-syndicate`, `emdash-transcripts`, funnel, protected media if needed, storefront | A documented, audited 1.0, and a real comic migrated from WordPress or Tapas runs on Cloudflare |
| **4. Beyond** | — | `emdash-activitypub` | — |

**Phase 1** closed with the demo comic on Cloudflare: new comics reached subscribers by email (through SMTP), and feeds, likes, views and comments worked. A real comic migration moved to phase 3, because it needs a creator's WordPress or Tapas site, or a test WordPress site built for it. The importers are built and tested against sample exports, and may change to fit what later phases add.

---

## 9. Verification backlog

V1 (Workers Free) is done, and V2, V4–V12 and V14–V18 (phase 2: bridge-call budgets, reader accounts, Stripe, Patreon and the Workers checks, all three still open on the demo) are tracked in [`emdash-plugins` §14](https://github.com/matterandmotion/emdash-plugins/blob/main/docs/architecture.md#14-verification-backlog). Webcomic-specific:

| # | Question | How |
|---|---|---|
| V3 | ~~Image transforms on Cloudflare~~ **Done.** The `IMAGES` binding flattens animated GIFs to a single-frame WebP; locally, sharp keeps the animation. EmDash returns the original for any requested dimension above 4000 px, so an 800×6000 strip gets no transformed sizes. Without `EMDASH_SITE_URL` there are no transforms at all. The fixes are in §3.1 and §3.3. | Preview deploy |
| V13 | **Partly done (local).** A native plugin's field widget (`widget: "<pluginId>:<name>"`) does replace the repeater editor, and it ships in the admin bundle. The plugin must set `admin.entry` in `definePlugin`. Media uploads go one file per request (no batch endpoint), so bulk upload loops. The React UI itself still needs a browser test. | Local spike |

---

## 10. Open questions

1. **One series or many.** The model supports multiple series, and the template shows series navigation for now (decided 2026-12-01). Whether to hide it on single-series sites will be decided after reviewing a working version together.

---

## 11. Decision log

These decisions are specific to the kit. Shared decisions (D1, D3–D12, D14, D16, D17, D19, D21–D32) are in the [`emdash-plugins` decision log](https://github.com/matterandmotion/emdash-plugins/blob/main/docs/architecture.md#16-decision-log).

| ID | Decision | Rationale | Alternatives considered |
|---|---|---|---|
| D2 | Two repos: `emdash-plugins` (general-purpose packages) and `emdash-webcomic-kit` (webcomic template, comics package, CLI) | Clear separation of concerns between the general-purpose layer and the webcomic kit | One monorepo holding both |
| D13 | Importers are a Node CLI that writes through the REST API | Sandbox limits, large media, resumability | An importer plugin |
| D15 | Long webtoon images are stored as segments of at most 4000 px | EmDash skips transforms when a requested dimension exceeds 4000 px (`MAX_TRANSFORM_DIMENSION`), so taller images are always served at full size (V3) | Serving originals |
| D18 | Comic URLs are `/<series>/<slug>`, and early access is `/early/<series>/<slug>` | Readable, shareable URLs; series slugs are checked against reserved route names | `/comic/<series>/<number>` |
| D20 | No early-access teasers in public listings | A comic stays invisible to the public until release, so there's nothing to leak or keep in sync | "Coming soon to supporters" cards |
| D33 | Public pages opt into the route cache one by one (`cachePublic()`), with no `routeRules`; personal pages send `private, no-store` | A route rule for `/[series]` also matches `/account` and `/early`, and a cached page is served to signed-in readers too | Pattern rules |
| D34 | The early-access page gives every reader who can't open a comic the same `200` locked page, with nothing about the comic, and redirects after release only to the published comic's own path | A guessed or crafted address must not confirm that an unpublished comic exists, nor redirect off the site | Distinct 404 and "not yet" pages; redirecting by the address's series |
| D35 | Until a shared package is on npm, the kit's `phase2` branch installs it from a `pnpm pack` tarball vendored into the template; `main` stays on npm | One copy of `emdash`, CI and fresh clones work, and `main` never depends on unpublished code | Links into the other repository; pkg.pr.new builds |
| D36 | `migrate` creates supporter tiers only on a site that has none; otherwise the creator adds and ranks new tiers by hand | A reader's best tier opens everything ranked at or below it, so where a new tier goes is the creator's choice | Always creating missing tiers at rank 1 |
| D37 | Supporter emails run from the `supporterEmails()` plugin on EmDash's cron, not a Worker Cron Trigger | One code path on Node and Cloudflare | A Worker `scheduled` override on Cloudflare |
| D38 | Cached pages are the same for everyone: the header's account link, the bookmark buttons and the comment area start anonymous, and the browser fills in the reader's state | The route cache serves its anonymous copy to signed-in readers (P8) | Uncached comic pages for signed-in readers |
