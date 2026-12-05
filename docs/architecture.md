# Architecture plan

**Status:** draft v0.2 · **Date:** 2026-12-01 · **Targets:** EmDash ≥ 1.6.0

`emdash-webcomic-kit` is a complete webcomic site for [EmDash CMS](https://github.com/emdash-cms/emdash). This repo holds three things:
- a starter template;
- `emdash-comics`, which provides the comic admin tools and the reader components;
- `emdash-webcomic-cli`, which handles setup checks, migrations and imports.

Everything that isn't comic-specific comes from **[`emdash-plugins`](https://github.com/matterandmotion/emdash-plugins)**, as published npm packages. That covers series, release schedules and early access, payments, reader accounts, bookmarks, notifications, likes and views, and feeds.

This document covers the webcomic layer. The shared layer is described in the [`emdash-plugins` architecture](https://github.com/matterandmotion/emdash-plugins/blob/main/docs/architecture.md):
- platform facts (P1–P12);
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
  - sets `number` and `early_access_at`;
  - creates and schedules the entries;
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

The `readerGuard()` check arrives with `emdash-readers` in phase 2.

**Phase 2 (kit branch `phase2`, built):** `doctor` fails when the project depends on `emdash-readers` and `src/middleware.ts` doesn't import and call `readerGuard()` (comments don't count), checks that the readers sign-in provider is registered (`/auth/mode`) and that the site can send email (`settings/email`), and has an "Early access" check: releases, payments and readers installed together, every tier a series' early access asks for (`early_access_tier` on a series with early-access days, or releases' `defaultTier`) exists in payments (`tiers/list`), and payments' own setup problems (`overview`; it never reads a key). `migrate` adds the pages plugins serve (`account`, `sign-in`, `sign-out` with readers; `early` with releases) to the reserved series slugs, fills releases' `seriesCollection`, and, on a site with no tiers yet, creates the missing ones through payments' `tiers/save` (no price, ranked 1, 2, … alphabetically; the creator adds a Stripe price or Patreon tier afterwards). Once payments has tiers it leaves new ones for the creator to add and rank, because a reader's best tier opens everything ranked at or below it (review finding S-1: a new tier at rank 1 opened its comics to every existing rank-1 supporter); `doctor` keeps warning about them. Doctor's reads are GETs plus payments' read-only admin routes `tiers/list` and `overview` (both `POST`, as plugin routes are).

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

**Status (phase 1):** the template installs `emdash-series`, `emdash-notify` and `emdash-engagement` (from npm) alongside `emdash-comics`, and builds its feeds with `emdash-feeds`. Built so far:
- navigation and series listings through the `emdash-series` helpers, with cache hints;
- structured data on comic pages (`ComicIssue` in a `ComicSeries` once `migrate` sets the profile);
- likes and view counts;
- comments and the comment form, shared with news posts;
- `/feed.xml`, `/<series>/feed.xml` and the news feed;
- the `/subscribe` pages;
- `src/middleware.ts` for old query-string addresses, read from `src/legacy-redirects.json`, which `import` fills in.

`migrate` sets the plugins' settings (reserved series slugs from the site's own top-level pages, the `periodical-art` profile, the announced collection). Checked against a local dev site: `doctor`, `migrate` and `doctor` again came back clean; a series named `subscribe` was refused on publish; a WordPress import's `/?p=` and `/?comic=` addresses redirected; and imported comments showed on the comic page. Not built yet: the home layouts, early access, supporter pages and feeds, cast and tag pages, `robots.txt`, and the route-cache rules.

**Phase 2 (kit branch `phase2`, built):** reader accounts and early access.
- **Plugins.** `emdash-payments`, `emdash-readers` and `emdash-bookmarks` join `emdash-releases`, vendored the same way (§7). `readers({ layout: "./src/layouts/Reader.astro", purgeTargets: ["mm-bookmarks", "mm-notify", "mm-payments"] })` gives the settings plugin, the sign-in provider and the integration; the reader pages render in the site's layout (noindex), styled through the `--readers-*` properties from the design tokens. Payments is installed with no keys; its pages came with P2-09b's second stage (below).
- **Middleware.** `sequence(readerGuard(), legacy redirects)`. The guard is checked by the smoke test with a reader's bearer token and by the e2e script with a reader's session.
- **Header.** An account icon links to `/account` for everyone (signed-out visitors land on `/sign-in`), so cached pages stay right. The admin link shows only for staff (Contributor and up), since the guard keeps readers out of the admin.
- **Early access.** `/early/[series]/[slug]` and `/early` (§5.2). Series pages show the release status from `getReleaseStatus()`: the schedule, a hiatus banner, or a countdown to the next release, localised in the browser by a 30-line inline script (`LocalTimes.astro`), and a link to `/early` when the series has early-access days.
- **Route caching.** `cache: { provider }` in `astro.config.mjs` (`memoryCache()` on Node, `cacheCloudflare()` on Workers) and no `routeRules`, because a pattern such as `/[series]` also matches `/account` and `/early`. Public pages call `cachePublic(Astro, "entry" | "listing" | "feed")` from `src/lib/cache.ts` (entries 300 s + 1 h stale-while-revalidate, listings 60 s + 10 min, feeds and the sitemap 300 s + 1 h) next to the cache hints of their queries, whose tags let EmDash clear them on content changes. Personal pages send `private, no-store` and never call it. The smoke test checks both ways (`X-Astro-Cache: HIT` the second time, or never). Cached pages are the anonymous render, so signed-in readers see EmDash's comment form with name and email fields there; `Discussion.astro` fills them in the browser (P2-09b stage 2).
- **Seed.** Unchanged: the release profile was already in it (P2-10), and The Lighthouse asks for seven days of early access at the `supporter` tier. Tiers live in payments' storage, which a seed can't write, so a fresh site gets its first tier from `migrate` (above) and its price or Patreon tier from the creator.
- **Tests.** `pnpm smoke` adds 44 checks (4 in `scripts/smoke.mjs`, 40 in `scripts/smoke-early.mjs`): a built site has no dev bypass and no email, so it writes an administrator and a reader with API tokens straight into the database, then schedules a canary comic through the REST API, so EmDash's and the plugins' own code runs. `e2e/early-access.mjs` (39 checks, run by hand, not in CI) drives `astro dev`: sign-up through the console email, the guard, anonymous and non-supporter refusals without leaks, a supporter grant written into payments' storage, reading the comic, and the redirect at release. `pnpm leaks` (`e2e/leak-suite.mjs`, in CI after the smoke test, about 15 s) is the leak suite from `emdash-plugins` (shared `e2e/leak-probe.mjs` and `e2e/leak-lib.mjs`) on the template's Node build: comics in early access, not yet open, supporter-only and draft, a scheduled and a draft post, and an unpublished edit of a published comic, each with canaries; anonymous visitors, a Subscriber and a supporter (sessions and device-flow bearer tokens) each get 0 leaks in about 390 probes, the route cache never serves a supporter's render to anonymous visitors, and the controls (admin, the supporter's session on `/early`, a published comic) see their canaries. It also has a remote mode for the Cloudflare demo (`e2e/README.md`).

**Phase 2, P2-09b stage 1 (kit branch `phase2`, built):** account and reading features.
- **Vendoring.** `emdash-notify` joins the vendored packages (§7) for its supporter emails and the shared `account/export`/`account/purge` answers.
- **Supporter emails.** `supporterEmails({ earlyPath: "/early/{series}/{slug}" })` from `@matterandmotion/emdash-notify/supporters` in `astro.config.mjs`: the `mm-supporter-emails` plugin runs notify's task on EmDash's cron every five minutes, one code path on Node and Cloudflare (no Worker Cron Trigger of its own as well; notify's README says to use one or the other). The links need the site's address (`EMDASH_SITE_URL`: wrangler `vars` on Cloudflare, the server's environment on Node); `doctor` has a "Supporter emails" check that warns without one (`GET /_emdash/api/settings/domain`, `siteOrigin`).
- **`/account`.** The template's own `src/pages/account.astro` (the readers integration then skips its page) on `AccountShell`: continue reading, bookmarks (paged, with remove buttons) and follows from `emdash-bookmarks`' server helpers, then "Your data" and sign-out. `private, no-store`; anonymous visitors get a 303 to `/sign-in?next=%2Faccount`. Stage 2 added the membership sections (below).
- **Buttons and "continue reading".** Comic pages have Bookmark and Follow series buttons and record progress (scroll position); series pages a follow button and a "Continue reading" line; the home page a "Continue reading" list. The HTML is the same for everyone (buttons unpressed); `src/scripts/reading.ts` calls `initBookmarks()` once per page and reads the reader's places (`progress/get`, `progress/list`, or the browser's guest data). Links go to `/comic/<id>`, which now also takes a published comic's ID (302). Guest data merges on the first signed-in page load; `/account` reloads once after a merge so its lists show it.
- **Tests.** `pnpm smoke` adds 14 checks: the supporter-email task's `run` route answers 401 anonymously (and an unknown plugin 404, so it's registered), and in `scripts/smoke-account.mjs` the buttons' markup on cached pages, `/comic/<id>`, and with a reader signed in through readers' verify route (a stored sign-in token, as the leak suite does), the account page's sections, its lists after bookmarking, following and recording progress through the plugin's routes, the same unpressed buttons in a signed-in render, export (bookmarks, payments and notify answer), deletion (the request needs email; the confirm step, with a stored deletion token, purges and deletes) and sign-out. The leak suite also probes `/comic/<id>` for every unpublished comic.

**Phase 2, P2-09b stage 2 (kit branch `phase2`, built):** support and membership.
- **Vendoring.** `emdash-payments` (supporter-only comments, feed tokens, `/astro` helpers and the components under `components/*.astro`, which work from the tarball), `emdash-releases` (`getEarlyEntry` and `listEarlyAccess` give a title and slug only in the `open` state; `listEarlyAccess` takes `canRead`) and `emdash-readers` (display names: on first sign-in, in `AccountShell`, and `DisplayNamePrompt` and `/browser`'s `fetchSignedInUser()` for comment areas) re-vendored from plugins `main`.
- **`/support`** (`private, no-store`): payments' tiers with `SupportButton` (monthly/yearly; the billing portal when the reader pays through Stripe; no button for a tier held through Patreon, Ko-fi or by hand), `TipJar` and payments' `BuyButton` once Stripe is set up, payments' `SupportLinks` to the creator's Patreon and Ko-fi pages (payments' `patreonPageUrl` and `kofiPageUrl` settings), and the supporter wall. Guest checkout follows payments' settings; the buttons show the Turnstile widget with `TURNSTILE_SITE_KEY` from `src/lib/support.ts`, and turn guest checkout off themselves when payments needs Turnstile and the template has no site key. The footer links to it.
- **`/account`** adds `Memberships`, `LinkedEmails` and `PrivateFeed` (supporters only; others see what it's for), and thanks the reader on payments' `successPath` (`?support=thanks`). `/account/emails/confirm` is `EmailConfirm` in the reader layout. The components are styled from the design tokens (`src/styles/payments.css`).
- **Private feed** `/feed/supporters.xml?token=…`: `verifyFeedToken()` (checked live), then `listEarlyAccess(…, { canRead: access.canRead })`'s `open` entries as RSS items linking to `/early/<series>/<slug>`; `private, no-store`, `noindex`, no referrer, no cache rule, and the same `404` for every bad token or lapsed membership.
- **Early access.** The locked state is payments' `Locked` (a support link, a sign-in link) under the page's own heading; `/early` uses `listEarlyAccess`'s states.
- **Supporter-only comments** (off by default): payments' `supporterCommentCollections` (`comics`) is the switch and its `comment:beforeCreate` hook the real check. `Discussion.astro` reads the rule with payments' `getCommentRule()` (the hook's own rule, nothing about the reader, so cached pages may carry it; `minRank` 1 for any tier, a tier's rank, or `Infinity` for a tier that doesn't exist) and, in the browser, shows supporters and staff the form, other readers a support link and visitors a sign-in link (`/_emdash/api/auth/me`, then payments' `access/me` ranks). It also shows a signed-in reader who they comment as in the cached anonymous form, and gives a reader without a display name readers' prompt (a link to `/account`'s **Display name** section that comes back to `#comments`) instead of the form, which EmDash would refuse; a page rendered for that reader (uncached) shows the prompt from the server.
- **Tests.** `pnpm smoke` adds 19 checks (3 in `scripts/smoke.mjs`, 16 in `scripts/smoke-support.mjs`): `/support` with no tier, with a tier, for its holder and for another reader; the account sections; the confirmation page's three states; the feed's `404`s, the supporter's feed, rotation and revocation; supporter-only comments turned on and off; and the display-name prompt for a nameless reader. The leak suite probes `/support`, `/account/emails/confirm` and `/account/name`, requires the supporter feed (its own token must answer 200), and adds a check that comments on comics are refused to visitors and Subscribers once the rule is on.
- **Workers.** A local `wrangler dev` of the Cloudflare build ran `mm-supporter-emails` from the scheduled handler (`/cdn-cgi/handler/scheduled`): releases' opened comics, payments' supporters and notify's queue, all in-process from the cron hook.

**Phase 2, kit catch-up (kit branch `phase2`, built):** the template follows the shared packages' review fixes and the P2-12b review of the template.
- **Vendoring.** Every shared package re-vendored from plugins `main` after F3–F7: one `locked` answer for everything a reader can't open (the early page above), feed items dated by `openAt`, payments' `BuyButton` (with Turnstile), `SupportLinks` and `getCommentRule()`, notify 0.3.0's suppressions, and readers' review fixes (sign-in off when the Readers plugin is disabled, the confirm page naming the address, a site-wide `signInEmailsPerHour` cap, `+tag` addresses counted as one). The template docs say that disabling the Readers plugin turns reader sign-in off, and how to run on Node behind a proxy (`EMDASH_TRUSTED_PROXY_HEADERS`).
- **Template.** `ProductButton.astro` and `guestCheckout()` are gone (the payments components decide guest checkout themselves), the Patreon and Ko-fi addresses moved to payments' settings, `src/lib/comments.ts` wraps `getCommentRule()`, `Discussion.astro` uses `/astro/ui`'s `callRoute`, and `purgeTargets` lists `mm-payments` last.
- **CLI.** `migrate` creates tiers only on a site without any (S-1, above). `doctor` adds "Account deletion" (warns when `purgeTargets` lists `mm-payments` before another target), "Sign-in limits" (warns, for a site that isn't local and doesn't answer through Cloudflare, when neither `astro.config` nor doctor's own environment sets trusted proxy headers: a Node server then can't tell readers' networks apart), and notes on the navigation index check that the index blocks deleting the fields it covers ([EmDash upgrades](emdash-upgrades.md) §2).
- **Tests.** The smoke test checks one locked page for every address a reader can't open, the redirect after release for crafted series segments (`%2F`, `%5C`, `%09%2F`, `%2F%2F`), the product button with and without Turnstile, and the Patreon and Ko-fi links; `e2e/early-access.mjs` checks the same states with sessions; the CLI tests cover the tier rule, the purge order, the sign-in limits check and the index note.

**Seed.** The seed merges the **serial** and **release** profiles from `emdash-plugins` with the **comic extension** below and the site's own fields. It includes a `posts` collection for news.

**Pages**
- Home, with layouts: latest page, latest page plus news, or a series grid.
- `/[series]/[slug]` for published comics, and `/early/[series]/[slug]` for early access (always `no-store`) (D18).
  - Series slugs can't take top-level route names (`early`, `feed.xml`, `account`, `sign-in`, `support`, `search`, `archive`, `cast`, `_emdash`, …). The template passes this reserved list to `emdash-series`.
  - A comic URL with the wrong series in it redirects to the correct one.
  - EmDash collection URL patterns only support `{slug}`, `{id}` and date tokens, not custom fields. So the `comics` collection's pattern is `/comic/{slug}`, and `/comic/<slug>` redirects (301) to the canonical `/<series>/<slug>`. Admin "View" links and previews still work through the redirect. The template's own `/sitemap.xml` lists the canonical URLs and replaces EmDash's default sitemap. (Phase 0.)
- A supporters-only early-access page, gated like `/early/*`.
- Archives: thumbnails, list, calendar and by chapter. Public listings show **no early-access teasers** (D20).
- Series, chapter, cast, character and tag pages.
- Search: a template endpoint over published content, including `transcript_text`.
- Support (tiers, tips, products) and account pages (built in phase 2).

**Endpoints**
- `/feed.xml` and `/[series]/feed.xml`, built with `emdash-feeds`.
- Private supporter feeds (`/feed/supporters.xml?token=…`, built in phase 2).
- `robots.txt` with an AI-crawler policy.
- The sitemap, with canonical URLs. It pages through comics in large chunks, or switches to a sitemap index for big archives: one 5,000-comic sitemap took 200–379 ms CPU on Workers (V8).

**`src/middleware.ts`**
- `readerGuard()` from `emdash-readers`.
- Legacy redirects that core can't handle, such as WordPress `?comic=` and `?p=` query URLs. These come from the import's redirect map.

**Wiring**
- `astro.config` has Cloudflare and Node variants and installs the shared plugins in-process (D6).
- EmDash needs the site's address **when the site is built**: without it, it emits plain `<img>` tags with no transforms or `srcset` on Cloudflare (V3). A Worker var alone isn't enough, because the Cloudflare adapter loads `vars` after EmDash has read the address. So `astro.config` reads `EMDASH_SITE_URL` from the environment, else from the wrangler config's `vars` (with wrangler's `unstable_readConfig`, as the adapter does), and passes it to EmDash as `siteUrl`. `WRANGLER_CONFIG` picks another wrangler config, one per deployment. On Node, the template passes no `siteUrl`: EmDash reads `EMDASH_SITE_URL` from the server's environment at run time, so set it when starting the server (production setup on Node refuses to run without it). Links in emails use it, supporter emails' included. Checked on a Workers deploy: images got `srcset` and resized WebP, and GIF pages stayed untouched.
- `readers({ purgeTargets: ["mm-bookmarks", "mm-notify", "mm-payments"] })`: payments last, because deletion stops at the first target that fails and payments' purge cancels Stripe subscriptions, which can't be undone.
- Admin white-labelling ("Comic Studio").
- Route-cache rules. Listings and feeds use a short `maxAge` plus stale-while-revalidate.

**Design.** Tokens, light and dark themes, accessible defaults.

**Distribution.** `npm create astro@latest -- --template github:matterandmotion/emdash-webcomic-kit/templates/webcomic`.

---

## 4. Content contract

The template's seed is built from three parts:

| Part | Source | Covers |
|---|---|---|
| Serial profile | `emdash-series` | `series` and `chapters` collections; installment fields `series`, `chapter`, `number` |
| Release profile | `emdash-releases` | series `early_access_days`, `early_access_tier`, `members_only`; installment fields `early_access_at`, `access_tier`, `members_only` |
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
  Admin->>Rel: POST slots/reserve?n=12 (admin session, CAS per slot)
  Admin->>Core: create entries (REST) with early_access_at, then schedule at slots
  Core->>Series: content:beforeSave → assign number (updateIf counter)
  Core->>Rel: content:afterSchedule → fill early_access_at if empty
  Note over Core: at the scheduled time core publishes (on-time since 1.6)
  Core->>Notify: content:afterPublish → CAS notified:<id> → queue
  Notify->>Notify: cron drains queue via Resend
```

### 5.2 Early access in the template

The template follows the shared model ([emdash-plugins §7.1](https://github.com/matterandmotion/emdash-plugins/blob/main/docs/architecture.md#71-early-access-and-supporter-only-content)):

- **Scheduled until release.** An early-access comic stays *scheduled* until its public release, so it never shows up in public listings, feeds, search, the sitemap or `nav`.
- **The `/early/[series]/[slug]` route.** It always sends `Cache-Control: private, no-store`. For each request it:
  1. asks `emdash-payments` `access/check` whether the signed-in reader is entitled;
  2. if so, loads the entry from `emdash-releases` `gated/entry`;
  3. renders it with `<ComicReader>`.
- **At release.** Core publishes the comic at its scheduled time. The comic then appears at `/[series]/[slug]`, and the `/early/...` URL redirects there.
- **Public archives** show nothing about the comic until that point (D20).

**As built (phase 2, kit branch `phase2`).** The route calls `getEarlyEntry` (releases) with `canRead: tierCheck(Astro)` (payments), so releases' hub route answers first and payments' `access/check` runs only when the window is open; the comic renders with `<ComicReader>` and `<Transcript>`. Every answer, redirects and errors included, is `private, no-store`. The states:
- **open**: the comic, with an "Early access · public on …" banner, only under the comic's own series;
- **locked** (`200`): everything else a reader can't open: early access not started, a tier they don't hold, not signed in, a comic asked for under another series, an unknown slug, a comic never in early access. One page for all of them, with nothing about the comic (no title, series, tier or dates) and no reads of the series or tiers: payments' `Locked` panel with a link to `/support` and, signed out, a sign-in link with `next` back to the page. Since releases' F5 fixes, `getEarlyEntry()` answers `locked` for all of these, so a guessed slug can't confirm that an unpublished comic exists;
- **released**: a `302` to the comic's public page under its own series (read from the published comic, else releases' `url` when it's a path on this site), never to the address's series segment, which anyone can type (review finding S-3: `/early/%2Fevil.example/<slug>` redirected to `//evil.example/<slug>`); `comicPath()` encodes both parts;
- **unavailable** (`503`): releases couldn't be reached.

Readers without access never see the comic's title, pages, transcript or notes (the smoke test and the e2e script check for canary strings and the image's storage key). `/early` lists what the signed-in reader can open; readers without the tier see how many comics are waiting, and signed-out visitors see neither.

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
├─ e2e/                   Playwright tests against the template
├─ docs/                  architecture.md, guides
├─ .changeset/
└─ .github/workflows/
```

**Tooling.** The same as `emdash-plugins`:
- pnpm, TypeScript (strict), Node ≥ 22.16;
- `@emdash-cms/plugin-cli` and tsdown for builds;
- vitest and Playwright for tests;
- changesets for releases.

**Working with `emdash-plugins`**
- **Dependencies.** The kit depends on **published** `@matterandmotion/emdash-*` versions. Renovate opens PRs when new versions come out.
- **Testing unreleased changes.** CI can test against a `emdash-plugins` **preview build** (pkg.pr.new) by manual dispatch. Use it when a shared change needs checking before release.
- **Local development.** Check out both repos side by side in the same folder. The opt-in `pnpm dev:link` script links local `emdash-plugins` builds. It's off by default, so a fresh clone always builds against published versions.
- **Unreleased shared packages (phase 2).** Kit work that needs a shared package that isn't on npm yet lives on the long-lived kit branch `phase2`, and the template installs that package from a tarball in `templates/webcomic/vendor/`, with a `file:./vendor/<scope>-<name>.tgz` dependency. `pnpm vendor:plugins` (`scripts/vendor-plugins.mjs`) builds the packages listed in the script in an `emdash-plugins` checkout (`EMDASH_PLUGINS_DIR`, default `../emdash-plugins`; use its `main`), packs them with `pnpm pack` under names without a version, records the source commit in `vendor/sources.json`, and runs `pnpm install` so the lockfile gets the new checksums. Commit the tarballs and the lockfile together, so CI and fresh clones work. A tarball installs like an npm package, so the site still has one copy of `emdash`. `pnpm create astro --template` copies `vendor/` along with the template, and the `file:` paths stay valid in the copy. The CLI also lists the vendored `emdash-releases` as a dev dependency, for the test that keeps its copy of the release profile in step (`test/releases.test.ts`). `emdash-notify` is on npm (0.2.0) but vendored as well, for its unreleased supporter emails and the shared `account/export`/`account/purge` answers: when notify 0.3.0 is released, take it off `PACKAGES` and go back to npm `^0.3.0` as below.

  **After a package is published:** take it off `PACKAGES` in the script, run it again (which deletes the tarball and rewrites `sources.json`), point the template's dependency (and the CLI's dev dependency, for `emdash-releases`) at the npm version, and run `pnpm install`. For `emdash-releases`, the CLI can then depend on it and import `releaseProfile()`, as it does `serialProfile()`, and drop `src/releases.ts`. When the list is empty, delete the script, the `vendor:plugins` script and `vendor/`, then merge `phase2` into `main`.

**CI**
1. Lint, typecheck and unit tests.
2. Template e2e on Node, with plugins in-process and then sandboxed (workerd).
3. The template **leak suite**, the same checks as in `emdash-plugins`, run against the real template (built in phase 2: `pnpm leaks` after `pnpm smoke`).
4. A Cloudflare preview (on demand or nightly, once an account token is configured).

---

## 8. Roadmap

The phases are ordered by dependency rather than by calendar. One date shapes the order: **Tapas closes on 31 March 2027**. That puts the importer and a usable reader site first. Shared packages ship from `emdash-plugins` in the same phases.

| Phase | This repo | From `emdash-plugins` | Done when |
|---|---|---|---|
| **0. Foundations** | Repo, CI, a bare template on Node and Workers Paid, `readerGuard()` wiring, the demo comic, the template leak-suite harness, V3 | Toolkit, fixture site, preview releases, spikes | The template deploys on both targets and content contract v0 is frozen |
| **1. Read comics** (Toocheke free parity). **Done, 4 December 2026.** | `emdash-comics` (widgets, components, bulk upload with plain scheduling), template pages, CLI `doctor`/`migrate`/`import` (WXR + Tapas, with comments) | `emdash-series`, `emdash-feeds`, `emdash-notify`, `emdash-engagement` | The template runs on Cloudflare with the demo comic, and email updates reach subscribers |
| **2. Support the creator** (Premium parity). **Next.** | Early-access route and pages, support and account pages, bulk upload with slots and early access | `emdash-readers`, `emdash-bookmarks`, `emdash-releases`, `emdash-payments` | Early access works end to end with Stripe and Patreon on Cloudflare, and the leak suite passes |
| **3. Reach and polish** | More importers (Webcomic, Webtoon, ComicFury, Manga+Press, ComicControl, Grawlix), accessibility audit, template i18n | `emdash-syndicate`, `emdash-transcripts`, funnel, protected media if needed, storefront | A documented, audited 1.0, and a real comic migrated from WordPress or Tapas runs on Cloudflare |
| **4. Beyond** | — | `emdash-activitypub` | — |

**Phase 1** closed with the demo comic on Cloudflare: new comics reached subscribers by email (through SMTP), and feeds, likes, views and comments worked. A real comic migration moved to phase 3, because it needs a creator's WordPress or Tapas site, or a test WordPress site built for it. The importers are built and tested against sample exports, and may change to fit what later phases add.

---

## 9. Verification backlog

V1 (Workers Free) is done, and V2, V4–V12 are tracked in [`emdash-plugins` §14](https://github.com/matterandmotion/emdash-plugins/blob/main/docs/architecture.md#14-verification-backlog). Webcomic-specific:

| # | Question | How |
|---|---|---|
| V3 | ~~Image transforms on Cloudflare~~ **Done.** The `IMAGES` binding flattens animated GIFs to a single-frame WebP; locally, sharp keeps the animation. EmDash returns the original for any requested dimension above 4000 px, so an 800×6000 strip gets no transformed sizes. Without `EMDASH_SITE_URL` there are no transforms at all. The fixes are in §3.1 and §3.3. | Preview deploy |
| V13 | **Partly done (local).** A native plugin's field widget (`widget: "<pluginId>:<name>"`) does replace the repeater editor, and it ships in the admin bundle. The plugin must set `admin.entry` in `definePlugin`. Media uploads go one file per request (no batch endpoint), so bulk upload loops. The React UI itself still needs a browser test. | Local spike |

---

## 10. Open questions

1. **One series or many.** The model supports multiple series, and the template shows series navigation for now (decided 2026-12-01). Whether to hide it on single-series sites will be decided after reviewing a working version together.

---

## 11. Decision log

These decisions are specific to the kit. Shared decisions (D1, D3–D12, D14, D16, D17, D19) are in the [`emdash-plugins` decision log](https://github.com/matterandmotion/emdash-plugins/blob/main/docs/architecture.md#16-decision-log).

| ID | Decision | Rationale | Alternatives considered |
|---|---|---|---|
| D2 | Two repos: `emdash-plugins` (general-purpose packages) and `emdash-webcomic-kit` (webcomic template, comics package, CLI) | Clear separation of concerns between the general-purpose layer and the webcomic kit | One monorepo holding both |
| D13 | Importers are a Node CLI that writes through the REST API | Sandbox limits, large media, resumability | An importer plugin |
| D15 | Long webtoon images are stored as segments of at most 4000 px | EmDash skips transforms when a requested dimension exceeds 4000 px (`MAX_TRANSFORM_DIMENSION`), so taller images are always served at full size (V3) | Serving originals |
| D18 | Comic URLs are `/<series>/<slug>`, and early access is `/early/<series>/<slug>` | Readable, shareable URLs; series slugs are checked against reserved route names | `/comic/<series>/<number>` |
| D20 | No early-access teasers in public listings | A comic stays invisible to the public until release, so there's nothing to leak or keep in sync | "Coming soon to supporters" cards |
