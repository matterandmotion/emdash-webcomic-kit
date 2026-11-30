# Architecture plan

**Status:** draft v0.1 · **Date:** 2026-11-30 · **Targets:** EmDash ≥ 1.6.0

This document describes how `emdash-webcomic-kit` is built: which packages exist, what each owns, how they work together inside EmDash's plugin rules, how money and reader access work, and what we build first.

Every platform claim here was checked against the EmDash 1.6.0 source, and many were also tested on a local site with native and sandboxed test plugins. An independent review then checked this plan against that evidence, and v0.1 includes its fixes. Items still to be confirmed (mostly on Cloudflare) are listed in [§14](#14-verification-backlog-phase-0).

---

## 1. Goals and non-goals

**Goals**
- **A complete webcomic site.** At least everything Toocheke offers (free and Premium), plus features other tools have proven: reader accounts with reading history, read-through analytics, community transcripts, release-buffer alerts, content-warning taxonomies and anti-AI defaults.
- **Fully open source (MIT).** No paid tiers, no licence checks, no feature gating. Built for the community.
- **Modular.** Shared packages (payments, reader accounts, notifications, series, releases, feeds) have **no webcomic knowledge**. A blog, a web-serial site or a podcast can use any of them on its own.
- **Cloudflare first, Node too.** Cloudflare Workers Paid (D1 + R2) is the primary target. Self-hosted Node (SQLite) is also supported.
- **Portable data.** Importers cover every legacy tool, and every package can export its data as JSON.

**Non-goals for v1**
- **Workers Free as a supported target.** V1 (2026-11-30) measured a stock EmDash 1.6.0 site on a Free account:
  - **Over the documented 10 ms limit:** about half of page views, every setup request (up to 313 ms) and cron all went over it.
  - **No rejections at low volume:** Cloudflare still didn't reject any of the 95 invocations.

  So Free works on a best-effort basis for small sites, but it isn't a target we design or test for.
- **Hosting at scale.** No hosting platform, discovery network or multi-tenant service.
- **Some features come later.** ActivityPub, a storefront and real protected media are in [§13](#13-roadmap).
- **Not replacing Patreon or Ko-fi.** We integrate with them and add a direct Stripe option with no platform fee.

---

## 2. Platform facts that drive this design

| # | Fact (EmDash 1.6.0) | Consequence |
|---|---|---|
| P1 | No plugin API creates collections, fields or taxonomies. Seeds apply once, at setup. Taxonomy terms carry only a `description`, with no custom data. | The **template owns the content model**. Plugins are *configured* to point at fields and check them with `schema:read`. Schema changes ship as migrations ([§6.5](#65-versioning-and-migrations)). Anything with metadata (series, chapters) is a **collection**, not a taxonomy. |
| P2 | Plugins have no way to talk to each other: no custom hooks or events, no shared storage, no enforced dependencies, and self-origin HTTP is blocked. | Plugins cooperate only through **shared content plus core hooks**, or through **trusted site code**. Site code can call plugin routes in-process: `locals.emdash.handlePluginApiRoute` when a user is signed in, or `withEmDashRuntime(…)` otherwise. |
| P3 | Plugin routes live under `/_emdash/api/plugins/<id>/<name>` and can return JSON, RSS/Atom/JSON Feed, ActivityPub/JRD JSON, text or images. They **cannot** return HTML or generic XML, set cookies or custom headers, or use any other path. This applies to native plugins too. | Pages, root paths (`/feed.xml`, `/.well-known/*`), cookies and HTML live in the **template** or in a native package's **Astro integration**. |
| P4 | Standard-format plugins run in-process or sandboxed from the same build. Every hook has a **5 s default timeout** in both modes. Sandboxed plugins also get 50 ms CPU and 30 bridge calls; these two limits are enforced only on Cloudflare. | Reusable plugins use **standard format**. Every handler stays small, chunked and idempotent. |
| P5 | Native plugins add React admin UI, Portable Text blocks with Astro renderers, page fragments, constructor options and env bindings. They are npm-only and can't go in the registry. | A package is native **only** when it needs those features. |
| P6 | Plugin storage has indexes, real unique indexes, `compareAndSet` (insert-if-absent) and guarded `updateIf`. There are no transactions, and storage is private to each plugin. | Ledgers and counters are race-safe through CAS and `updateIf`. Each plugin owns its data and exposes it only through its routes. |
| P7 | `ctx.content.create` runs save hooks; `ctx.content.update` runs **none**. On collections with revisions, `update` writes only the **draft revision**. A failing `afterSave` stops later plugins' `afterSave` hooks. `afterPublish` fires on **every** publish. | Plugins never depend on hooks firing after their own updates. Field values are set before publishing, and an entry is re-published through `content:publish` when needed. After-hooks use `errorPolicy: "continue"`. Reactions to publish events are deduplicated. |
| P8 | `Astro.locals.user` is set on public pages for any signed-in role. Public plugin routes never see the user; private routes with `permission: "content:read"` do. The route cache **ignores cookies**, and a response is kept out of it **only when `locals.user` is set or the response says `private`/`no-store`**. | Readers are **EmDash Subscriber users**. Any response that varies by reader, or that must never be shared, sends `Cache-Control: private, no-store`. |
| P9 | Subscribers hold `content:read` (published entries over REST), `media:read` (the whole media library) and `taxonomies:read`. Only Contributors and above hold `content:read_drafts`, which covers drafts and **scheduled** entries. | **Supporter-only content is never published** until it becomes public ([§7.2](#72-early-access-and-supporter-only-content)). Template middleware blocks the media API and the admin for readers ([§8](#8-identity-and-access-model)). |
| P10 | `ctx.email` sends one message per call and can't set custom headers. Cron runs ≤10 tasks per minute for the whole site, one at a time. There is no private media and no plugin cache purge. Purges after a scheduled publish are unreliable. | Bulk email goes through an email provider's API. Background work is chunked. Listings use short cache lifetimes rather than depending on purges. |
| P11 | Sandboxed webhooks get exact raw body bytes and declared headers. WebCrypto HMAC-SHA256 works everywhere. MD5 and `subtle.timingSafeEqual` exist in workerd but **not** in Node's WebCrypto. plugin-cli bundles can't import `node:*`. Encrypted `secret` settings are available. | Payments can be a standard plugin. The toolkit ships **pure-JS MD5 and a constant-time compare** as the main implementation, not as a fallback. |
| P12 | On Cloudflare, images with any side over 4000 px skip transforms. Animated GIFs survive the local transform (as animated WebP); the Cloudflare `IMAGES` binding is untested. Media keys are ULIDs (80 random bits). | Tall webtoon strips are stored as segments of at most 4000 px, and animated pages keep their originals. Early-access art is "unlisted": reachable only through no-store supporter renders, with the media API closed to readers. |

---

## 3. Design principles

1. **The template is the composition root.** It owns the schema, wires the plugins, renders the pages, and decides any flow that involves more than one plugin.
2. **Plugins never decide to call each other.** Each plugin works alone, given the content fields it's configured for. The rare cross-plugin call (such as account deletion) is a list of targets the **template** passes to a native package. A plugin never discovers peers on its own.
3. **Plugins are configured, not hard-coded.** Collection, field and taxonomy names come from settings, which each plugin checks on activation. Every plugin has a Block Kit **setup check** page.
4. **Standard format by default.** A package is native only for React admin, Portable Text renderers, auth providers, Astro integrations or private bindings.
5. **A plugin only when needed.** Ship a plugin only for hooks, storage, routes, cron or admin UI. Otherwise ship a library or Astro components.
6. **Supporter-only content stays unpublished.** Early-access and members-only entries are drafts or scheduled entries. Only a trusted, no-store path serves them to entitled readers.
7. **Idempotent everywhere.** Assume at-least-once delivery, 5 s timeouts, retries, repeated `afterPublish` events, and after-hook chains that can break. Provider event IDs and entry IDs are CAS keys.
8. **Atomic counters and ledgers.** Use `updateIf` and `compareAndSet`, never read-modify-write.
9. **Check features, not versions.** Plugins look for the fields they need instead of comparing a contract version number.
10. **Small bundles.** No vendor SDKs: use `fetch`-based adapters and pure-JS crypto. Stay under the sandbox limits of 128 KiB per file and 256 KiB total.
11. **Accessibility and portability are part of the model.** Alt text and transcripts are first-class fields. Every package can export its data.
12. **Test where it runs.** CI runs plugins in-process and sandboxed (workerd). Limits and caching are checked on a Cloudflare preview before release, because Node enforces neither the CPU nor the bridge-call limit.

---

## 4. System overview

```mermaid
flowchart TB
  subgraph TPL["templates/webcomic — composition root"]
    seed["seed.json<br/>(content contract)"]
    mw["src/middleware.ts<br/>reader guard · legacy redirects"]
    pages["Astro pages & endpoints<br/>reader, early access, archives, feeds, account, support"]
    config["astro.config<br/>wires all packages"]
  end

  subgraph V["Webcomic vertical"]
    comics["emdash-comics<br/>native: admin widgets, bulk upload,<br/>PT blocks, Astro reader components"]
    cli["emdash-webcomic-cli<br/>doctor · migrate · import"]
  end

  subgraph S["Shared creator layer (no webcomic knowledge)"]
    series["emdash-series<br/>standard"]
    releases["emdash-releases<br/>standard"]
    payments["emdash-payments<br/>standard"]
    readers["emdash-readers<br/>native: auth provider"]
    bookmarks["emdash-bookmarks<br/>standard"]
    notify["emdash-notify<br/>standard"]
    engagement["emdash-engagement<br/>standard"]
    feeds["emdash-feeds<br/>library"]
  end

  toolkit["emdash-plugin-toolkit<br/>library bundled into plugins"]
  core[("EmDash core<br/>content · media · comments · auth · cron · cache")]

  TPL --> V
  TPL --> S
  V --> core
  S --> core
  S -. bundles .-> toolkit
  V -. bundles .-> toolkit
```

How the parts reach each other:
- **Template → plugins.** In-process route calls, plus each package's `/astro` helpers.
- **Plugins → plugins.** Nothing direct. One plugin only sees another's effects through **shared content**. For example, `releases` writes `early_access_at` and the template reads it.
- **Browser → plugins.** Public routes (subscribe, like) and private routes that use the reader's session (bookmarks, checkout, "my access").
- **Admin UI → plugins.** The React admin pages from `emdash-comics` run in the editor's browser and can call any plugin's private routes with the admin session. For example, the bulk uploader asks `releases` to reserve publishing slots.
- **CLI → site.** The EmDash REST API with an API token, used for migrations and imports.

---

## 5. Package catalog

All packages are published under the npm scope `@matterandmotion`. Package names are `emdash-<name>`, repo folders are `packages/<name>`, and plugin IDs are `mm-<name>` ([§12](#12-conventions)).

| Package | Kind | Layer | Owns | Phase |
|---|---|---|---|---|
| `emdash-plugin-toolkit` | library | foundation | — (helpers) | 0 |
| `emdash-series` | standard plugin + `/astro` + seed fragment | shared | per-series number counters | 1 |
| `emdash-feeds` | library | shared | — | 1 |
| `emdash-notify` | standard plugin + `/astro` | shared | subscribers, send queue, send log | 1 |
| `emdash-engagement` | standard plugin + `/astro` | shared | like/view counters, top lists | 1 |
| `emdash-comics` | native plugin + `/astro` + seed fragment | vertical | — (admin UI, components, transcript mirroring hook) | 1 |
| `emdash-webcomic-cli` | Node CLI | vertical | import state files | 1 |
| `templates/webcomic` | Astro starter template | composition root | content model, pages, middleware | 0–1 |
| `emdash-readers` | native package: auth provider + Astro integration | shared | — (readers are core users) | 2 |
| `emdash-bookmarks` | standard plugin + `/astro` | shared | bookmarks, reading progress, follows | 2 |
| `emdash-releases` | standard plugin + `/astro` + seed fragment | shared | cadence rules, slot reservations, hiatus state | 2 |
| `emdash-payments` | standard plugin + `/astro` | shared | customers, orders, subscriptions, grants, tiers, feed tokens, webhook log | 2 |
| `emdash-syndicate` | standard plugin | shared | post log | 3 |
| `emdash-transcripts` | standard plugin | shared | transcript submissions, moderation queue | 3 |
| `emdash-protected-media` | native package | shared | private bucket, signed URLs | 3 (if needed) |
| `emdash-storefront` | standard plugin | shared | product catalog, delivery | 3+ |
| `emdash-activitypub` | native package + Astro integration | shared | followers, outbox | 4 |

### 5.1 `emdash-plugin-toolkit` (library)

A small, tree-shakeable library that gets bundled into each plugin. It contains:
- **Contract checks.** `requireCollection`, `requireField(type, indexed)` and `requireTaxonomy`, all built on `schema:read`, plus a ready-made Block Kit **setup check** page.
- **Idempotency.** `once(storage, key)` built on `compareAndSet`. Counters with `updateIf` that support *increment* and *bump-to-max*.
- **Crypto.** HMAC-SHA256 through WebCrypto, a **pure-JS MD5/HMAC-MD5**, and a **constant-time compare**. These behave the same in workerd, Miniflare and Node, without `node:*` imports.
- **Hook wrappers.** try/catch, structured logs and a time-budget guard that stops well before the 5 s timeout.
- **Plugin ID resolution** for `/astro` helpers: the config slug, or a registry `r_…` ID computed from the publisher DID and slug.
- **Test helpers** built on `@emdash-cms/plugin-test`.
- **Schema-migration engine** used by the CLI ([§6.5](#65-versioning-and-migrations)).

### 5.2 `emdash-series` (standard plugin)

**Purpose.** Gives any collection a serial structure: series → chapter → installment. It knows nothing about comics or about early access.

- **Auto-numbering in `content:beforeSave`.** When an installment has no `number`, the plugin takes the next one from a per-series counter using an atomic `updateIf` increment. When a save carries an explicit `number` (imports, manual edits), it **bumps the counter to at least that value**, so later automatic numbers never collide.
- **Structured data via `page:metadata`.** JSON-LD (`ComicSeries`/`ComicIssue`, `BookSeries`, `PodcastSeries`/`PodcastEpisode` or `CreativeWorkSeries`, chosen per collection) and Open Graph tags. These only ever describe **published** entries.
- **Routes.**
  - Public `nav`: previous/next/first/last/random among **published** entries.
  - Private `health`: gaps, duplicate numbers, missing alt text.
- **Admin.** A dashboard widget listing each series with its count, latest entry and health warnings.
- **`/astro` helpers.** `getSeriesNav()`, `getArchive()`, `getRandomEntry()` and `getChapters()`. They run template-side queries on indexed fields, so the results are cacheable and cost no bridge calls.
- **Settings.** Installment collections, series field, number field, chapter field and schema.org profile.
- **Reuse.** Web-serial chapters, podcast episodes, devlogs.

### 5.3 `emdash-releases` (standard plugin)

**Purpose.** Controls when installments come out and who sees them first. It handles release schedules, early access and members-only content.

- **Cadence.** Rules per series, such as "Mon & Thu 09:00 America/New_York". The private route `slots/reserve?n=` **reserves** the next free slots using `compareAndSet` on slot keys, so two uploads can't claim the same slot.
- **Buffer alerts.** It counts scheduled entries still waiting. Below a threshold it sends an admin alert (one `ctx.email` message) and shows a dashboard warning.
- **Hiatus mode.** Pauses reservations. A public `status` route feeds the template's banner and countdown.
- **Early-access window.** In `content:afterSchedule`, it sets `early_access_at = scheduledAt − early_access_days`, reading `early_access_days` from the entry's **series** entry. It does this only if the field is empty. The bulk uploader sets the field directly when it creates entries, so this hook is the safety net. Writes happen while the entry is still scheduled (unpublished), so the draft-revision behaviour of `update` (P7) is harmless.
- **Trusted read path.** Hub-only routes with `permission: "plugins:manage"`, which readers can't call directly:
  - `gated/entry`: returns a scheduled or members-only entry with its latest draft revision data (`content:revisions:read`), but only once `early_access_at <= now`;
  - `gated/list`: lists what is currently in early access.

  The template calls these only after `payments` has said yes ([§7.2](#72-early-access-and-supporter-only-content)).
- **Status changes.** It never changes status through `update()`. Scheduling goes through `ctx.content.schedule()`.
- **Reuse.** Any serialized publishing that wants patron early access.

### 5.4 `emdash-payments` (standard plugin)

**Purpose.** Takes money in and decides access, for any site. The full design is in [§9](#9-payments-design).

- **Providers in v1.** Stripe, Patreon and Ko-fi. Polar, Paddle, Memberful and Buy Me a Coffee come later. Lemon Squeezy is skipped because it shuts down on 2027-03-31.
- **Routes.**

  | Route | Access | What it does |
  |---|---|---|
  | `webhooks/stripe`, `webhooks/patreon`, `webhooks/kofi` | public, raw body | Receive provider webhooks |
  | `checkout/create` | private (`content:read`) | Binds the checkout to the signed-in reader through `client_reference_id`. Guests use the public `checkout/guest`, which matches them by email later. |
  | `access/me`, `portal` | private | Uses `ctx.user` only |
  | `access/check`, `account/purge`, `feeds/verify` | hub-only (`plugins:manage`) | Called by the template |

- **Hook.** An optional `comment:beforeCreate` rule limits commenting on chosen collections to tier holders. It needs `users:read`. `authorUserId` is set for commenters who have a session.
- **Cron.** Grant-expiry sweeps and Patreon reconciliation in chunks.
- **Admin.** Block Kit pages for Providers, Tiers, Supporters, Grants, Linked emails and the Webhook log, plus a dashboard widget showing supporter count and recurring revenue.
- **`/astro` helpers.** `getAccess(Astro, { tier })`, `<SupportButton>`, `<TipJar>` and `<Locked>`.

### 5.5 `emdash-readers` (native: auth provider + Astro integration)

**Purpose.** Public reader accounts that are real EmDash users with the **Subscriber** role.

- **Auth provider.** An `AuthProviderDescriptor` for magic-link sign-in. The sign-up policy is configurable: open, invite-only or allowed domains. It has rate limits and optional Turnstile. A reader who signs in with a magic link has proven control of that email.
- **Pages.** `/sign-in`, `/account` and `/sign-out` are injected by the package's **Astro integration**, not by auth-provider routes (that shortcut skips runtime setup). Templates can override them.
- **Account export and deletion.** The template passes a list of **purge targets** in config: `readers({ purgeTargets: ["mm-payments", "mm-bookmarks", "mm-notify"] })`. Readers calls each target's hub-only `account/purge` route through `withEmDashRuntime`, then deletes the user.
  - `payments` cancels active Stripe subscriptions before purging.
  - Comments can't be deleted through the plugin API, so the account page explains that comments stay (anonymised where core allows).
- **Later.** "Sign in with Patreon" (OAuth), which links the reader to their Patreon membership.
- **Reuse.** Any EmDash site that wants public accounts.

### 5.6 `emdash-bookmarks` (standard plugin)

**Purpose.** Per-reader bookmarks, reading progress ("continue reading") and follows. Data lives in plugin storage, keyed by user ID.

- **Signed-in readers.** Private routes (`permission: "content:read"`) receive `ctx.user`. The components call them with `X-EmDash-Request: 1`.
- **Guests.** Guest data lives in `localStorage` and is merged into the account on sign-in.
- **Purge.** Exposes `account/purge` (hub-only).
- **Reuse.** Web serials, podcasts ("continue listening"), long-form series.

### 5.7 `emdash-notify` (standard plugin)

**Purpose.** "Email me when there's a new page," per series.

**Routes**
- Public routes with tokens: `subscribe`, `confirm` (double opt-in), `manage`, `unsubscribe` and a one-click `unsubscribe/post`.
- Public webhook routes for the email provider's **bounce and complaint** events.
- Hub-only `account/purge`.

**How sends happen**
1. A `content:afterPublish` hook (low `priority` number, so it runs early) checks three things:
   - `compareAndSet("notified:<entryId>")`, so republishing an edit doesn't send twice;
   - whether `publishedAt` is within the last N hours, so a back catalogue that's imported or republished doesn't trigger a mass email;
   - whether the collection and series are configured for notifications.
2. It then queues the send.
3. A cron drains the queue in batches through an email-provider adapter over `ctx.http`. **Resend** is the default and the first adapter (D19). Postmark, Brevo, Amazon SES and Mailgun can follow behind the same interface. The provider API carries `List-Unsubscribe` and `List-Unsubscribe-Post` headers, which `ctx.email` can't set.
4. Before sending, it checks the entry is still published.

**Safety net**
- A reconciliation cron finds published entries that were never notified, which covers a missed `afterPublish` in an aborted hook chain.
- Optional Discord webhook posts.

**Reuse.** Any serial or blog.

### 5.8 `emdash-engagement` (standard plugin)

**Purpose.** Likes, views and top lists.

- **Visitor identity.** A visitor ID of `HMAC(ip + user agent, daily salt)`, plus bot filtering.
- **Counters.** Updated with `updateIf`.
- **Routes.** Public routes called from client JS, so cached pages stay cacheable.
- **Phase 3.** A read-through funnel showing where readers drop off, by chapter.
- **Reuse.** Any content site.

### 5.9 `emdash-feeds` (library)

**Purpose.** RSS 2.0, Atom and JSON Feed builders, used by template endpoints.

- **Feeds.** Site-wide, per series and per chapter, with image enclosures and `media:content` thumbnails. They include **published entries only**.
- **Private supporter feeds** are optional. Each reader gets a token-bearing URL.
  1. The template endpoint uses `withEmDashRuntime` (feed readers are anonymous), passes the token to `payments` `feeds/verify`, and gets back the reader's access.
  2. If access is granted, it fetches early-access entries from `releases` `gated/list`.
  3. It responds with `Cache-Control: private, no-store`.
- **Why a library.** Root paths and `<link rel="alternate">` autodiscovery need the template anyway.

### 5.10 `emdash-comics` (native plugin + `/astro`)

**Purpose.** Everything comic-specific that needs React admin UI or Astro rendering.

**Admin (React)**
- **Comic pages widget** for the `pages` repeater:
  - multi-file drag-and-drop;
  - tall images sliced client-side into segments of at most 4000 px;
  - reordering;
  - per-page alt text, transcript and hover text;
  - optional desktop and mobile variants.
- **Series and chapter pickers** for the indexed `series` and `chapter` string fields.
- **Bulk upload page.** Turns many images into many comic entries:
  - reserves slots in `releases`;
  - sets `number` and `early_access_at`;
  - creates and schedules the entries;
  - supports backdating, skipping duplicates and undoing a batch.
- **Portable Text blocks.** A comic embed and a character card, each with an Astro renderer.

**Hook**
- `content:beforeSave` copies transcripts from the `pages` repeater into a searchable plain-text `transcript_text` field. Raw repeater JSON makes poor search snippets.

**`/astro` components**
- `<ComicReader mode="paged | webtoon | manga">`: right-to-left reading, two-page spreads, zoom, fullscreen.
- `<ComicNav>`: keyboard, swipe and click-to-next.
- `<ArchiveGrid>`, `<ChapterList>`, `<CastGrid>`, `<Transcript>`, `<ContentWarnings>`.
- `<AgeGate>`: client-side and soft, the same model as Toocheke.
- Preloading of the next page.

### 5.11 `emdash-webcomic-cli` (Node CLI)

**Commands**
- `doctor` checks the config, plugin IDs, required fields, bindings, and whether the reader guard is active.
- `migrate` adds fields that a newer kit version needs ([§6.5](#65-versioning-and-migrations)).
- `import <source>` brings an existing comic over. Every import is resumable, has a dry run, and writes a redirect map. Sources:

  | Source type | Covers |
  |---|---|
  | WordPress export (WXR) | Comic Easel, ComicPress, ComicPost, Toocheke, Manga+Press |
  | SQL dump | Webcomic, ComicControl, Grawlix |
  | Crawler (asks you to confirm you hold the rights) | Tapas, Webtoon Canvas, ComicFury |
  | Folder | Rarebit, Hugo and Jekyll comic sites |

  WordPress **comments** are imported too, through core's comment import.

**Why a CLI instead of a plugin.** Parsing exports and downloading thousands of images doesn't fit 50 ms isolates. The CLI uses `sharp` for slicing and writes through the REST API with an API token.

### 5.12 `templates/webcomic` (starter template)

- **Seed.** Merged from the package fragments plus the site's own fields ([§6](#6-content-contract)). It includes a `posts` collection for news.
- **Pages.**
  - Home, with a choice of layouts: latest page, latest page plus news, or a series grid.
  - `/[series]/[slug]` (published) and `/early/[series]/[slug]` (early access, always `no-store`) (D18).
    - Series slugs can't take top-level route names (`early`, `feed.xml`, `account`, `sign-in`, `support`, `search`, `archive`, `cast`, `_emdash`, …). `emdash-series` validates against a reserved list that the template provides.
    - A comic URL with the wrong series slug redirects to the correct one.
  - Archives: thumbnail, list, calendar and by chapter.
  - Series, chapter, cast, character and tag pages.
  - Search, served by a template endpoint over published content, including `transcript_text`.
  - Support (tiers, tips) and account pages.
- **Endpoints.** `/feed.xml`, `/[series]/feed.xml`, private feeds, `robots.txt` with an AI-crawler policy, and the sitemap.
- **`src/middleware.ts`.** This runs after EmDash's auth.
  - **Reader guard:** readers below Contributor can't reach `/_emdash/api/media*`, `/_emdash/api/mcp*` or `/_emdash/admin*`.
  - **Legacy redirects** that core can't handle, such as WordPress `?comic=` and `?p=` query URLs, using the import's redirect map.
- **Wiring and theme.**
  - `astro.config` has Cloudflare and Node variants, admin white-labelling ("Comic Studio") and route-cache rules.
  - Listings and feeds use a short `maxAge` with stale-while-revalidate, because purges after scheduled publishes aren't reliable.
  - Design tokens, light and dark themes, accessible defaults.
- **Distribution.** `npm create astro@latest -- --template github:matterandmotion/emdash-webcomic-kit/templates/webcomic`.

### 5.13 Later packages

| Package | Kind | Purpose |
|---|---|---|
| `emdash-syndicate` | standard plugin | Posts to Bluesky and Mastodon when an entry is published, deduplicated per entry, and resurfaces older archive entries. Evaluate the first-party AT Protocol plugin before building. |
| `emdash-transcripts` | standard plugin | Community transcripts for any media field: a public submission route with Turnstile, a moderation queue (Block Kit), and on approval a write into the entry followed by a re-publish through `content:publish`. Reusable for podcasts. |
| `emdash-protected-media` | native package | A private R2/S3 bucket with signed, expiring URLs served by an Astro route. For early-access art and paid downloads. |
| `emdash-storefront` | standard plugin | Product catalog and delivery. Payment and product grants stay in `payments`, and storefront asks the template for access decisions. |
| `emdash-activitypub` | native package + Astro integration | WebFinger, NodeInfo, actor and outbox. These need root paths, so the template has to wire them. |

### 5.14 Toocheke feature coverage

| Toocheke feature | Where it lives here |
|---|---|
| Comic post type, series, chapters, characters, tags | contract ([§6](#6-content-contract)) + `emdash-series` |
| Navigation (first/prev/next/latest/random, keyboard, swipe) | `emdash-series/astro` + `emdash-comics/astro` |
| Archive and homepage layouts | template + `emdash-comics/astro` |
| Desktop/mobile images, second language | `pages` repeater variants + EmDash per-field i18n |
| Transcripts, alt text | contract + `emdash-comics` widget + `transcript_text` search |
| Age verification, content warnings | `<AgeGate>` + `content_warnings` taxonomy |
| Likes, analytics, comic of the day | `emdash-engagement` + template |
| Bulk upload with auto-schedule | `emdash-comics` bulk page + `emdash-releases` slots |
| Importers (Comic Easel, Webcomic, Tapas, Webtoons) | `emdash-webcomic-cli` |
| Bluesky auto-post | `emdash-syndicate` (phase 3) |
| Image optimisation (AVIF/WebP) | EmDash core images |
| Manga reader (right-to-left, spreads, zoom) | `<ComicReader mode="manga">` |
| Email notifications (Premium) | `emdash-notify` |
| Patreon paywall, early access (Premium) | `emdash-payments` + `emdash-releases` |
| Buy print / original links (Premium) | contract link fields; `emdash-storefront` later |
| Image protection | `<ComicReader>` deterrents, reader guard, `emdash-protected-media` (later) |
| Continue reading | `emdash-bookmarks` |

---

## 6. Content contract

The **content contract** is the set of collections, fields and taxonomies that packages agree on. Packages ship **seed fragments**. The template merges them into `seed/seed.json` at build time and adds its own fields.

### 6.1 Serial profile (from `emdash-series`, generic)

**`series` collection.** title, slug, synopsis (Portable Text), square and tall covers, hero image, status (ongoing / complete / hiatus), indexed `sort_order`.

**`chapters` collection.** title, slug, indexed `series` (string), indexed `number` (integer), cover, summary, optional `part` (string, for book → chapter grouping).

**Installment fields** (added to any installment collection):

| Field | Type | Notes |
|---|---|---|
| `series` | string, **indexed**, required | Series slug. A string rather than a reference because plugins can't see references and can't filter by taxonomy, while both plugins and the template can filter on indexed fields. |
| `chapter` | string, **indexed** | Chapter slug, unique within a series. |
| `number` | integer, **indexed** | Filled in automatically. Navigation and ordering use it. |

### 6.2 Release profile (from `emdash-releases`, generic)

**Series fields:** `early_access_days` (integer), `early_access_tier` (string), `members_only` (boolean, default false).

**Installment fields:**

| Field | Type | Notes |
|---|---|---|
| `early_access_at` | datetime, **indexed** | When supporters can read a still-unpublished entry. |
| `access_tier` | string | Overrides the series tier. For a members-only entry, this is the tier needed forever. |
| `members_only` | boolean | The entry never publishes, so it is always served through the gated path. |

### 6.3 Comic extension (from `emdash-comics`)

**Installment fields** on the `comics` collection:

| Field | Type | Notes |
|---|---|---|
| `pages` | repeater: `image`, `alt` (string), `transcript` (text), `hovertext` (string) | One item per page or segment. Edited with the comic pages widget. |
| `transcript_text` | text, searchable | Copied from `pages` on save. |
| `thumbnail` | image | Optional. Falls back to the first page. |
| `notes` | Portable Text | The creator's notes below the page. |
| `buy_print_url`, `buy_original_url` | string (URL) | Toocheke Premium parity. |

**Series fields:** reading direction (ltr / rtl / vertical), rating, credits (repeater).

**Taxonomies (flat):** `characters`, `locations`, `tags`, `content_warnings`.

**`cast` collection:** name, slug, portrait, bio, series, first appearance. It is joined by slug to the `characters` taxonomy.

### 6.4 Why this shape

- **Indexed fields where plugins must query.** Plugins can only filter on indexed fields. Template queries can also filter on taxonomies and references.
- **Collections for anything with metadata.** Taxonomy terms carry only a description, so series and chapters are collections.
- **A repeater for comic pages.** EmDash has no gallery field and doesn't allow custom field types, so pages use a repeater with a native editor widget.
- **Separate fragments by concern.** Release and access fields live in the release profile, not the serial profile, so a site can use `series` without early access.

### 6.5 Versioning and migrations

- **Seeds only apply once.** The default `onConflict: "skip"` won't add new fields to an existing collection, so seeds can't upgrade a live site.
- **`emdash-webcomic-cli migrate`** compares each installed package's declared requirements with the live schema (REST, using a `schema:manage` token). It adds what's missing and never deletes or renames anything automatically.
- **Plugins check again on activation** and show anything missing on their setup page.
- **Breaking contract changes** require a major version and a migration note.

---

## 7. How the pieces cooperate

### 7.1 Publishing a comic page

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
  Notify->>Notify: cron drains queue via email provider batch API
```

### 7.2 Early access and supporter-only content

**Model.** An early-access entry stays **scheduled** for its public release time. A members-only entry stays a **draft**. Neither is published, so they **don't appear** in:
- the REST API for Subscribers (only Contributors and above can read drafts and scheduled entries);
- core search;
- sitemaps, feeds, listings or `nav`;
- the Open Graph and JSON-LD output.

Supporters reach these entries only through `/early/...`, which the template serves this way:

```mermaid
sequenceDiagram
  actor Reader
  participant Page as Template /early/[series]/[slug]
  participant Pay as emdash-payments (hub)
  participant Rel as emdash-releases (hub)

  Reader->>Page: GET /early/main/the-lighthouse
  Page->>Page: response is Cache-Control: private, no-store (always)
  alt no signed-in user
    Page-->>Reader: "Supporters read this early" + sign-in / support CTA
  else signed in
    Page->>Pay: handlePluginApiRoute(access/check, user, tier)
    alt not entitled
      Page-->>Reader: locked page + support CTA
    else entitled
      Page->>Rel: handlePluginApiRoute(gated/entry, series, slug)
      Rel-->>Page: entry + latest draft revision (only if early_access_at <= now)
      Page-->>Reader: full page
    end
  end
```

What happens around that path:
- **Release.** At the scheduled time, core publishes the entry. It then appears at `/<series>/<slug>`, and `/early/...` redirects there.
- **Notifications.** `notify` reacts to that publish, so emails go out at public release.
- **Listings.** Public archives and the home page show **no teasers** (D20): an entry is invisible to the public until its release. `releases` `gated/list` only feeds the supporters' own early-access page, which is gated like `/early/*`.
- **Images.** Early-access images are served only inside `no-store` supporter renders. The reader guard closes the media API and the admin to readers, and media keys are unguessable ULIDs. Real protection comes with `emdash-protected-media`.

### 7.3 Becoming a supporter with Stripe

```mermaid
sequenceDiagram
  actor Reader
  participant Comp as SupportButton (browser)
  participant Pay as emdash-payments
  participant Stripe

  Reader->>Comp: choose tier "Supporter"
  Comp->>Pay: POST checkout/create {tier} (private, session)
  Pay->>Stripe: Checkout Session (client_reference_id = userId, customer_email)
  Pay-->>Comp: { url }
  Comp->>Stripe: browser redirect to Checkout
  Stripe->>Pay: webhook (raw bytes) → verify → event "received"
  Pay->>Stripe: re-fetch subscription (authoritative state)
  Pay->>Pay: customer (CAS on email hash, userId) → subscription → grant → event "applied"
  Reader->>Pay: GET access/me (private) → grants by userId, then verified email
```

### 7.4 Patreon and Ko-fi

**Patreon**
- **Webhooks.** `members:pledge:*` events, verified with HMAC-MD5 using the toolkit's pure-JS MD5.
- **Nightly reconciliation.** Uses API v2 (`currently_entitled_tiers`). Each cron one-shot handles a few pages: about 4–6 when sandboxed (each page costs secret read + fetch + writes within 30 bridge calls), more when in-process. A cursor saved in storage picks up where the last run stopped.
- **Matching readers.** Members are matched by email. Later, "Sign in with Patreon" links accounts directly.

**Ko-fi**
- **Webhooks.** Form-encoded webhooks verified with a `verification_token`. They cover donations, subscriptions and shop orders.
- **Subscription grants.** These expire after the billing month plus a grace period, unless renewed.

### 7.5 Reader sign-in and library

1. A reader enters an email on `/sign-in`.
2. The `emdash-readers` provider sends a magic link. On first use it creates a **Subscriber** user, if the sign-up policy allows it.
3. `Astro.locals.user` is now set on every page.
4. `emdash-bookmarks` components call private routes that receive `ctx.user`.
5. `payments` `access/me` resolves grants by **user ID first**: `client_reference_id`, linked accounts, and emails the reader has proven ([§8](#8-identity-and-access-model)).

### 7.6 Migrating a comic

```
npx @matterandmotion/emdash-webcomic-cli import tapas \
  --series https://tapas.io/series/<name> --site https://mycomic.example \
  --token $EMDASH_API_TOKEN --confirm-rights
```

What the import does, in order:
1. Crawls the episodes.
2. Downloads the images.
3. Slices any image taller than 4000 px.
4. Uploads the media.
5. Creates the entries in order, with explicit numbers. The series counter bumps to match.
6. Imports comments where the source has them.
7. Writes the redirect map, used by core redirects and by the template middleware for query-string URLs.
8. Saves progress after every step, so a stopped import can resume.

During the import, notifications are suppressed by `notify`'s recency check. Staging mode keeps a half-imported site out of search engines.

---

## 8. Identity and access model

**Readers.** A reader is a core EmDash **user** with the **Subscriber** role, created by the `emdash-readers` auth provider. Comments, `Astro.locals.user` and private plugin routes all work for them natively.

**Reader guard.** Subscribers hold `content:read` and `media:read`. The template's `src/middleware.ts` therefore blocks readers (role below Contributor) from:
- `/_emdash/api/media*`
- `/_emdash/api/mcp*`
- `/_emdash/admin*`

`/_emdash/api/content*` stays open to readers because it only returns **published** entries, and supporter-only entries are never published. `emdash-webcomic-cli doctor` checks that the guard is active.

**How a payment is linked to a reader**
1. **By user ID.** Checkout started while signed in carries `client_reference_id = userId`. This is the normal case.
2. **By proven email.** Plugins can't see `emailVerified`, so the template passes it in hub calls. It is true by construction for magic-link readers.
3. **By linked email.** A reader who paid with another address (Patreon, Ko-fi, a guest checkout) can link it from `/account`. `payments` emails a confirmation link to that address and records it in `linked_emails` when it's confirmed.

**Gating rules**
- Content is gated in template routes (`getAccess()`) or in hub-only plugin routes. A **public** plugin route never decides access.
- Comments are gated by the `payments` rule.
- Feeds are gated by per-reader tokens, which can be rotated and are stored in `payments`.

**Caching**
- Every response that varies by reader, or must not be shared, sends `Cache-Control: private, no-store`. That covers `/early/*`, `/account*`, `/support` when signed in, and private feeds.
- Public pages are cached. Signed-in readers also receive the cached public HTML, which is fine because it's public.
- Personal touches (continue reading, like state) load client-side.

**Roles.** Admins and editors keep their normal EmDash roles. The reader guard keeps Subscribers out of the admin.

---

## 9. Payments design

### 9.1 Why one plugin owns money and access

Plugin storage is private, and cross-plugin calls happen only from trusted site code. If payments and access were separate plugins, every access check would need the template to broker data between them. So `emdash-payments` owns the whole path from payment to grant.

It stays modular **inside**, at the library level. Each of these sits behind an interface:
- provider adapters in `src/providers/{stripe,patreon,kofi}.ts`;
- the ledger in `src/ledger/*`;
- access rules in `src/access/*`.

Adding Polar or Paddle means adding one adapter file.

### 9.2 Ledger (plugin storage)

| Collection | Key | Indexes | Contents |
|---|---|---|---|
| `events` | `<provider>_<eventId>` | provider, state, receivedAt | `state`: `received` → `applied`, plus a payload summary |
| `customers` | `sha256(normalized email)` | **unique** userId, **unique** stripeCustomerId, **unique** patreonUserId | email, userId?, provider IDs |
| `linked_emails` | `sha256(email)` | userId | which user an extra email belongs to, and when it was confirmed |
| `subscriptions` | `<provider>_<id>` | customer, status, currentPeriodEnd | provider, tierId, status, period, `sourceUpdatedAt` |
| `orders` | `<provider>_<id>` | customer, createdAt | one-off payments (tips, product purchases) |
| `grants` | `<source>_<sourceId>_<tierOrProduct>` | customer, status, validUntil | kind (`tier` / `product`), validFrom, validUntil, `sourceUpdatedAt` |
| `tiers` | slug | rank | name, rank, provider mappings (Stripe price IDs, Patreon tier IDs, Ko-fi tier names) |
| `feed_tokens` | random token | userId | rotated on demand |

**Write rules**
- **Customers are keyed by an email hash** and written with `compareAndSet`, so two simultaneous webhooks for a new customer can't collide on a unique index.
- **Grant and subscription writes are guarded by `sourceUpdatedAt`** (`updateIf` where the stored value is older), so out-of-order events never overwrite newer state.
- **Stripe events cause a re-fetch** of the subscription or checkout object, and that fetched state is what gets recorded.

**Access decision**
1. Collect the reader's customers: by user ID, then by proven or linked emails.
2. Take their active grants: status active and `validUntil > now`.
3. Compare the highest tier rank with the required rank.

### 9.3 Webhook processing

1. **Verify the signature** over the raw bytes.
2. **Record the event** with `compareAndSet(eventKey, null, {state: "received"})`.
   - If it already exists with state **applied**, return 200.
   - If it exists with state **received**, it's a retry after a failure, so continue processing.
3. **Apply the event:** re-fetch from the provider if needed, then write the customer, subscription or order, and the grants.
4. **Mark the event applied** with `updateIf(state == "received")`, then return 200.

A failure at any step returns 5xx, so the provider retries.

**Cost.** A Stripe event costs about 8–9 bridge calls (secret read, event CAS, re-fetch, customer, subscription, grant, mark applied, log), well under 30. CPU is about 1 ms.

### 9.4 Secrets and configuration

- **Secrets.** These are all `type: "secret"` settings, AES-GCM encrypted and shown in the admin only as "set" or "not set":
  - the Stripe **restricted** key;
  - webhook signing secrets;
  - the Patreon client token, creator token and webhook secret;
  - the Ko-fi verification token.
- **`allowedHosts`.** `api.stripe.com`, `www.patreon.com`, `ko-fi.com`, plus the chosen email provider for receipts.
- **Tiers.** Set up in the admin, where each provider's price, tier or product IDs are mapped to a site tier.

### 9.5 Lifecycle

| Event | Handling |
|---|---|
| **Stripe** subscription created, renewed or updated | Re-fetch, then extend or update the grant |
| **Stripe** cancellation | Grant stays valid until the end of the paid period |
| **Stripe** refund or chargeback | Revoke the grant |
| **Stripe** failed payment | Grace period, then revoke |
| **Patreon** pledge create, update or delete | Update the grant; the nightly reconcile confirms it |
| **Ko-fi** donation | Record the order, plus an optional "supporter wall" entry |
| **Ko-fi** subscription payment | Grant for 1 month plus grace |
| **Ko-fi** shop order | Product grant |
| `account/purge` | Cancel active Stripe subscriptions, then delete customers, linked emails, grants and feed tokens for the user. Keep anonymised order totals for the creator's records. |

---

## 10. Deployment targets

| | **Cloudflare Workers Paid** (primary) | **Node, self-hosted** |
|---|---|---|
| Database | D1 | SQLite / libSQL (Postgres untested) |
| Media | R2 (S3 API credentials for direct uploads when needed) | local disk or S3-compatible |
| Image transforms | `IMAGES` binding | sharp, via Astro |
| Standard plugins | **in-process** by default (D6); sandbox supported | in-process by default; workerd sandbox supported |
| Native plugins | in-process | in-process |
| Cron | `* * * * *` Cron Trigger | in-process timer |
| Email | provider over HTTP for bulk; SMTP or Cloudflare Email for one-off messages | SMTP or an email provider |
| Caching | `cacheCloudflare()` route cache, short TTL plus stale-while-revalidate on listings | none, or a CDN in front |
| Workers Free | **best-effort, unsupported**. V1: runs at low volume despite exceeding 10 ms CPU. No sandbox (no Worker Loader). | — |

**Why the template runs standard plugins in-process (D6)**
- **No sandbox limits.** In-process plugins aren't held to the 50 ms CPU or 30 bridge-call limits, and they don't need the `LOADER` binding.
- **Same behaviour everywhere.** A plugin behaves the same on Node and Cloudflare.
- **The kit's own code is first-party.**

The 5 s default hook timeout still applies in-process, so hooks declare explicit timeouts and stay small. Every standard plugin is still **tested sandboxed** in CI and **published to the registry**, so a single plugin installed from the admin behaves the same.

---

## 11. Repository layout and tooling

```
emdash-webcomic-kit/
├─ packages/
│  ├─ plugin-toolkit/     @matterandmotion/emdash-plugin-toolkit
│  ├─ series/             @matterandmotion/emdash-series
│  ├─ releases/           @matterandmotion/emdash-releases
│  ├─ payments/           @matterandmotion/emdash-payments
│  ├─ readers/            @matterandmotion/emdash-readers
│  ├─ bookmarks/          @matterandmotion/emdash-bookmarks
│  ├─ notify/             @matterandmotion/emdash-notify
│  ├─ engagement/         @matterandmotion/emdash-engagement
│  ├─ feeds/              @matterandmotion/emdash-feeds
│  ├─ comics/             @matterandmotion/emdash-comics
│  └─ webcomic-cli/       @matterandmotion/emdash-webcomic-cli
├─ templates/
│  └─ webcomic/           starter template (seed, pages, middleware, config)
├─ examples/demo-comic/   CC0 sample comic for tests and the demo site
├─ e2e/                   Playwright tests against the template
├─ docs/                  architecture.md, decisions, package guides
├─ .changeset/            independent versioning
└─ .github/workflows/     CI
```

**Tooling**
- **Workspace and language:** pnpm workspaces, TypeScript (strict), Node ≥ 22.16.
- **Builds:** `@emdash-cms/plugin-cli` for standard plugins; tsdown for libraries and native packages.
- **Tests:** vitest with `@emdash-cms/plugin-test` for unit tests; Playwright for end-to-end tests against the template.

**CI steps**
1. Lint and typecheck.
2. Unit tests.
3. Template e2e on Node with plugins **in-process**.
4. The same e2e with plugins **sandboxed** under workerd.
5. A leak suite. As a Subscriber and as an anonymous visitor, it checks that no early-access entry, image or transcript can be reached through REST, search, feeds, the sitemap, OG tags, `nav` or the media API.
6. A run against the latest EmDash minor version, driven by Renovate.
7. A **Cloudflare preview** (on demand and nightly, once an account token is configured): deploy, then check limits, caching and images.

**Releases.** changesets publish each package independently to npm under `@matterandmotion`. Standard plugins are also published to the EmDash registry.

---

## 12. Conventions

**Naming**
- Packages are named `@matterandmotion/emdash-<name>`.
- Plugin IDs for config installs are `mm-<name>`. For example, the Stripe webhook URL is `/_emdash/api/plugins/mm-payments/webhooks/stripe`.
- A registry install gets an `r_…` ID, which the `/astro` helpers resolve. The docs recommend **one install path per site**.

**Compatibility**
- Each package declares `peerDependencies: { emdash: "^1.6.0" }` and manifest `requires: { "env:emdash": ">=1.6.0" }`.
- The supported range is widened only after CI passes.

**Settings**
- Keys are kebab-case.
- Secrets always use `type: "secret"`.
- Every collection, field or taxonomy reference is a setting. Its default matches the contract.

**Hooks**
- Each hook declares a `timeout` and does small, bounded work.
- After-hooks use `errorPolicy: "continue"`.
- Reactions to publishing are deduplicated by entry ID.
- Status changes only go through `content:publish` APIs.

**Routes**
- Public routes validate input with zod and rate-limit by hashed IP.
- Private routes ask for the least permission they need.
- Hub-only routes require `plugins:manage`.
- Webhook routes declare `request: { body: "bytes", headers: [...] }`.

**Crypto**
- Always use the toolkit's implementations: WebCrypto HMAC-SHA256, pure-JS MD5, constant-time compare.
- Never `node:*`, and never `subtle.timingSafeEqual`.

**Data, accessibility and i18n**
- Every plugin has an admin JSON export route, a hub-only `account/purge` route where it stores per-reader data, and an optional uninstall cleanup.
- Components meet WCAG 2.2 AA. Alt text and transcripts are surfaced to readers.
- Template strings are translatable. Content uses EmDash's per-field `translatable` flag.

**Docs.** Each package README covers what it does, install, settings, routes (with access level), hooks, data stored, purge behaviour and limits.

---

## 13. Roadmap

The phases are ordered by dependency rather than by calendar. One date shapes the order: **Tapas closes on 31 March 2027**. That makes the importer and a usable reader site the first priorities.

| Phase | Scope | Done when |
|---|---|---|
| **0. Foundations** | Monorepo, CI, `emdash-plugin-toolkit`, contract v0, a bare template on Node and on Cloudflare Workers Paid, the reader guard, a demo comic, the leak-suite harness, and the verification spikes in [§14](#14-verification-backlog-phase-0) | The template deploys on both targets, the spikes are answered, and contract v0 is frozen |
| **1. Read comics** (Toocheke free parity) | `emdash-series`, `emdash-comics` (widgets, components, bulk upload with plain scheduling), the template pages, `emdash-feeds`, `emdash-notify`, `emdash-engagement` (likes, views, top lists), and the CLI `doctor`/`migrate`/`import` (WXR + Tapas, with comments) | A real comic migrated from WordPress or Tapas runs on Cloudflare with email updates |
| **2. Support the creator** (Premium parity) | `emdash-readers`, `emdash-bookmarks`, `emdash-releases` (cadence, slots, buffer, hiatus, early access, gated read path), `emdash-payments` (Stripe, Patreon, Ko-fi, tiers, tips, patron comments, private feeds, linked emails) | Early access works end to end with Stripe and Patreon on Cloudflare, and the leak suite passes |
| **3. Reach and polish** | `emdash-syndicate`, `emdash-transcripts`, more importers (Webcomic, Webtoon, ComicFury, Manga+Press, ComicControl, Grawlix), the read-through funnel, an accessibility audit, template i18n, `emdash-protected-media` if needed, `emdash-storefront` | A documented, audited 1.0 |
| **4. Beyond webcomics** | `emdash-activitypub`, and a second vertical (web serials) that reuses the shared layer. Then decide whether the shared packages move to their own repo (package names don't change). | — |

---

## 14. Verification backlog (phase 0)

| # | Question | How |
|---|---|---|
| V1 | ~~Does stock EmDash run on **Workers Free** (10 ms CPU)?~~ **Done 2026-11-30.** Yes, at low volume. Every one of 95 invocations succeeded, yet page views had a median of 12 ms (max 59 ms), setup seed requests took 169–313 ms and cron took 29 ms. Enforcement is lenient, but this is outside the documented limit. Authenticated admin editing, media and sustained traffic weren't tested. | Stock `blog-cloudflare` template (without R2) on a Free test account, with `wrangler tail` CPU capture |
| V2 | How much headroom do sandboxed handlers have on **Workers Paid** (payments webhook, `notify` drain, Patreon reconcile)? Does a hub call into a sandboxed plugin get a fresh budget? | Preview deploy + wrangler tail |
| V3 | Do animated GIFs and images over 4000 px survive the Cloudflare `IMAGES` transform? What does it cost? | Preview deploy |
| V4 | Does an `AuthProviderDescriptor` support open-signup magic links that create Subscribers, with email delivery, on both targets? Do the integration-injected `/account` pages work? | Spike in `packages/readers` |
| V5 | Does `Cache-Control: private, no-store` keep `/early/*` out of `cacheCloudflare()`? Do listing TTLs behave as configured? Is the purge after a scheduled publish really unreliable? | Preview deploy |
| V6 | **Gated read path.** Can a plugin `ctx.content.get` + `getRevision` return the latest data for a *scheduled* entry and a *draft* members-only entry? Does core publish the latest draft revision on schedule? | Local spike |
| V7 | **Reader guard.** Does the template's `src/middleware.ts` run after EmDash auth for `/_emdash/*` routes, with `locals.user` set, so it can return 403? | Local spike |
| V8 | Do template queries that filter on an indexed string, order by `number` and use `gt`/`lt` perform well on D1 with 5,000 entries? | Preview deploy with generated data |
| V9 | Does a package built with plugin-cli and carrying an extra `./astro` export install cleanly from npm config and from the registry? | Local + registry dry run |
| V10 | Can native `emdash-readers` code call other plugins' `account/purge` through `withEmDashRuntime` on D1? | Preview deploy |
| V11 | Does `content:afterSchedule` fire for REST-scheduled entries, and can `ctx.content.update` set `early_access_at` on a scheduled entry so that it survives publish? | Local spike |
| V12 | **Leak suite baseline.** Can a Subscriber or an anonymous visitor reach a scheduled entry's data, images or transcript through REST, search, MCP, sitemap, feeds or `nav`? | Local + preview |

---

## 15. Open questions

Resolved on 2026-12-01: plugin ID prefix `mm-` (§12), URL scheme `/<series>/<slug>` (D18), Resend as the default email provider (D19), no teasers in public listings (D20).

1. **Monorepo or separate repos for the shared packages (D2).** Under review before phase 0 starts.
2. **Patron-only early-access emails.** These would join `notify` subscribers with `payments` grants. Options are a template-side cron or a later signed hub. To be designed in phase 2.
3. **Single series vs multiple series.** The model supports many. Should the template's default UX hide series until a second one exists?

---

## 16. Decision log

| ID | Decision | Rationale | Alternatives considered |
|---|---|---|---|
| D1 | MIT, fully FOSS, no paid tiers | Built for the community; MIT matches EmDash | AGPL/GPL (friction for plugin users), open-core (rejected) |
| D2 | Monorepo `emdash-webcomic-kit`; shared packages stay here until a second vertical exists | The name says what's inside; npm names don't depend on the repo, so a later split is free | `emdash-creator-kit` (too vague) |
| D3 | Cloudflare Workers Paid first, Node supported, Workers Free best-effort only | V1: stock EmDash regularly exceeds Free's 10 ms CPU limit and is only tolerated at low volume. Free has no sandbox. Upstream reports and our own earlier deploy agree. | Designing for Free |
| D4 | The template is the composition root; plugins never call each other on their own | P2: core has no inter-plugin channel | A site-side signed bus from day one (kept for later) |
| D5 | Standard format by default; native only for React admin, PT renderers, auth providers, Astro integrations | One build runs everywhere and can go in the registry | All-native |
| D6 | The template runs standard plugins in-process; CI also tests them sandboxed | No 50 ms/30-call limits and no LOADER binding; same behaviour on Node and Cloudflare. The 5 s hook timeout still applies. | Sandboxed by default |
| D7 | Readers are EmDash Subscriber users, created by our auth provider | Comments, sessions and private routes work natively | A separate identity system |
| D8 | Payments link to readers by **user ID first** (checkout `client_reference_id`), then proven or linked emails | Plugins can't see `emailVerified`, and checkout email often differs from account email | Email-only matching |
| D9 | `emdash-payments` owns money **and** access | Grants are in private storage; splitting would mean template brokering on every check | Separate payments and access plugins |
| D10 | Supporter-only content is **never published early**: scheduled (early access) or draft (members only), served by a hub-only gated read path behind `/early/*` with `no-store` | Subscribers can read all published content over REST; published-plus-gate leaks through REST, media, search, feeds, OG and the cache | Published entry + `public_at` gate (rejected after review) |
| D11 | Series and chapters are collections, plus indexed string fields on installments; `number` is an indexed integer | Term metadata isn't possible; plugins can't filter on taxonomies or see references | Taxonomies with term data; reference fields |
| D12 | Feeds are a library used by template endpoints | Root paths and autodiscovery need the template | A feed plugin route |
| D13 | Importers are a Node CLI writing through REST | Sandbox limits, large media, resumable imports | An importer plugin |
| D14 | v1 providers: Stripe, Patreon, Ko-fi | What webcomic creators use; Lemon Squeezy shuts down 2027-03-31 | Polar, Paddle, Memberful, BMaC later |
| D15 | Long webtoon images are stored as segments of at most 4000 px | Cloudflare skips transforms above 4000 px | Serving originals |
| D16 | The template's reader guard blocks the media API, MCP and the admin for readers | Subscribers hold `media:read`; readers don't belong in the admin | Leaving core defaults |
| D17 | Pure-JS MD5 and a constant-time compare in the toolkit are the main crypto implementations | Node's WebCrypto lacks MD5 and `timingSafeEqual`; plugin-cli rejects `node:*` | Runtime feature detection with a `node:crypto` fallback |
| D18 | Comic URLs are `/<series>/<slug>`; early access is `/early/<series>/<slug>` | Readable, shareable URLs. Series slugs are checked against reserved route names. | `/comic/<series>/<number>` |
| D19 | Resend is the default and first email provider for `emdash-notify` | Easiest to set up; others can follow behind the same adapter interface | Brevo, Amazon SES |
| D20 | No early-access teasers in public listings | An entry stays invisible to the public until release; nothing to leak or keep in sync | "Coming soon to supporters" cards |
