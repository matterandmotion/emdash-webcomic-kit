# EmDash upgrades

The kit does a few things outside EmDash's public APIs, because EmDash has no API for them yet. An EmDash update can break each one quietly. This page lists them and what to check before an update is merged. Renovate's `emdash` pull request links here.

When a workaround is added or retired, update this page in the same commit.

## Before merging an EmDash update

1. Read EmDash's release notes for every version in the jump (`packages/core/CHANGELOG.md` in `emdash-cms/emdash`). Look for anything that touches the items below.
2. Let CI run `pnpm check` and `pnpm smoke`. The smoke test covers the comments workaround.
3. Go through each item below and make the changes it calls for before merging, not after.
4. If the update changes something the shared packages rely on, check `emdash-plugins` too (its `docs/architecture.md` §2 lists the facts P1–P25 they're built on).
5. Locally, run `doctor`, `migrate --dry-run`, `migrate` and a fixture import against an `astro dev` site (section 3), and build the template for Cloudflare (`EMDASH_TARGET=cloudflare astro build`), which CI doesn't do.
6. Set `@cloudflare/kumo` in `packages/comics/package.json` (peer and dev dependency) to the exact version the new `@emdash-cms/admin` pins (`npm view @emdash-cms/admin@<version> dependencies`). Renovate leaves Kumo alone, because a different version breaks npm installs of the template (CI's `template-copy` job catches it). A change to the peer range needs a patch changeset for comics.

## 1. Comments written straight to the database (`emdash-webcomic import`)

**What we do.** The importers (`import wordpress` and `import tapas`) insert rows into `_emdash_comments`, through the SQLite file or `wrangler d1 execute --file`. EmDash's own WordPress-plugin import does the same from inside the site (`importCommentsFromPlugin`). There's no supported alternative:
- the public comment endpoint posts as a new visitor, with today's date;
- the admin comments API and the plugin API (`ctx.comments`) can't create comments;
- site transfer only imports into an empty site.

The code is in `packages/webcomic-cli/src/import/comments.ts`.

**What guards it.**
- **Column check.** `checkCommentsTable` reads the table's columns and leaves comments out, with a message, when one it writes is missing.
- **Smoke test.** The template's smoke test writes a comment with the CLI's code and reads it back through `GET /_emdash/api/comments/:collection/:contentId`.
- **Write order.** Comments are written before their comic is published, so a first import never leaves a stale cached page or comment list.

**Check on each update.**
- **Has a migration changed `_emdash_comments`?** Search `packages/core/src/database/migrations/` in EmDash for the table name. Up to 1.7.0 only these touch it:
  - `027_comments`, which creates it;
  - `028_drop_author_url`;
  - `033_optimize_content_indexes`.

  Reactions (`044`) and editorial comments (`099`) use tables of their own.

  These changes need updates to `COMMENT_COLUMNS`, `insertStatements`, `commentRows` and the test table in `test/import.test.ts`:
  - a new required column with no default;
  - a renamed column;
  - a new status value;
  - a change to how replies are threaded (today they hang off the thread's root comment).
- **Can comments be imported through EmDash now?** That could be an admin route, a plugin API method or an exported import function. If so:
  - switch the CLI to it and delete the direct writes;
  - remove the database requirement for comments from the CLI README;
  - drop the smoke test's comment check.
- **Is there a supported way to clear caches?** Direct writes don't clear EmDash's object cache (the `comments` namespace) or its route cache. Tested on 2 December 2026 (EmDash 1.6.0, `memoryCache()` on Node and `kvCache()` in local workerd with D1):
  - a page rendering `<Comments>` (which uses `getComments()`) kept serving its cached list after a direct write;
  - the public REST list isn't cached, and showed the row at once;
  - any comment posted or moderated through EmDash cleared the cache;
  - otherwise the row showed when the cached copy expired (an hour by default).

  So a comment added to a comic that's already published, for example by a re-run after a failed comment write, can be late. If EmDash adds a cache-clear command or route (discussion #4428), call it after writing comments. The smoke test reads the REST list, so it can't catch a change in caching; re-run the cache test (`memoryCache()` plus a page with `<Comments>`) if comment caching changes.
- **Has the public comment API changed?** The smoke test reads `data.items` from the public list for a published comic. Since 1.7.0 the list answers 404 for drafts, scheduled entries and trashed entries.

## 2. The composite navigation index (`emdash-webcomic migrate`, `emdash-series`)

**What we do.** `migrate` creates `mm_series_nav_comics` on `ec_comics (series, number, id)` with plain SQL, and `doctor` checks that it exists. EmDash only makes single-field indexes, which navigation queries can't use (P13). The SQL comes from `navigationIndexSql()` in `@matterandmotion/emdash-series/profile`.

**What it costs.** EmDash doesn't know about the index, so while it exists the comics' `series` and `number` fields can't be deleted: EmDash drops a field's column with `ALTER TABLE … DROP COLUMN`, and SQLite (D1 too) refuses to drop a column an index uses. The delete fails with an error. On Node it's rolled back and the field stays; on D1, where EmDash's `withTransaction` runs the steps one by one, the field's record and its single-field index can already be gone while the column stays (read in EmDash 1.7.0's `deleteField`, not tried). The kit never needs those fields gone (`emdash-series` needs both), but to delete one anyway, drop the index first (`DROP INDEX mm_series_nav_comics;`, through `wrangler d1 execute` on Cloudflare or the SQLite file on Node); `migrate` creates it again once both fields are back. `doctor`'s navigation-index check says so when the index is there.

**Check on each update.**
- Can the schema API declare multi-field indexes now? If so, declare the index there and retire the SQL from `migrate`, `doctor` and the series profile.
- Does deleting a field drop the indexes on its column first? If so, the note above (and `doctor`'s) can go.
- Did content tables stop being named `ec_<collection>`?
- After updating a dev site, run `emdash-webcomic doctor`. EmDash could drop indexes it doesn't know about during a schema change, and `doctor` reports the index as missing if that happens. Running `migrate` again recreates it.

## 3. REST shapes the CLI relies on

`packages/webcomic-cli/src/site.ts` calls EmDash's REST API directly:
- schema, fields and taxonomies;
- content (including trash, publish and schedule);
- media upload;
- terms;
- redirects;
- plugin settings.

`test/fake-site.ts` copies those shapes, so unit tests won't notice when EmDash changes them. After an update, run `doctor`, `migrate --dry-run` and a fixture import against a local dev site (the recipe is in the CLI README).

These also matter:
- the token scopes in EmDash's `SCOPE_RULES` (`/_emdash/api/admin/*` and plugin routes need the `admin` scope);
- the format of `emdash login`'s `~/.config/emdash/auth.json`, which the CLI reads.

## 4. The site address at build time (template)

**What we do.** Up to 1.6.0, EmDash only let Astro resize its images when it knew the site's address while the site was built (`image.remotePatterns`). The Cloudflare adapter copies the wrangler config's `vars` into the build environment too late for that, so the template's `astro.config.mjs` reads `EMDASH_SITE_URL` from `vars` itself, with wrangler's `unstable_readConfig`, and passes it to EmDash as `siteUrl`.

**Since 1.7.0** (EmDash #4701), pages rendered on demand get resized images without a build-time address; prerendered pages still need one. Tested locally on 4 December 2026: a Node build and a Cloudflare build (under `wrangler dev`, with the address only as a run-time var) both served `/_image` `srcset`s and WebP images with no build-time address. The template keeps `wranglerVar()` until the same is seen on a real Cloudflare deploy, because the local Images binding isn't the real one. After that, drop `wranglerVar()` and the `doctor` warning about a missing `EMDASH_SITE_URL` var. The site still needs `EMDASH_SITE_URL` at run time: production setup refuses to run without it (`SITE_URL_REQUIRED`).

**Check on each update** (EmDash, `@astrojs/cloudflare` or wrangler):
- Has `wranglerVar()` been retired yet (see above)? If not, is the on-demand image path still in place?
- Does wrangler still export `unstable_readConfig` with the same arguments? A Cloudflare build fails if it doesn't.
- After deploying, check that a comic page's `<img>` has a `srcset` pointing at `/_image`.

## Per-version notes

### 1.7.0 (released 2026-12-01, adopted 2026-12-04)

Upgraded with `@emdash-cms/cloudflare` and `@emdash-cms/admin` 1.7.0, and the CLI's `@emdash-cms/gutenberg-to-portable-text` raised to `^1.7.0`. Peer ranges stay at `^1.6.0`: nothing in the kit needs 1.7.0. Locally, `pnpm check`, `pnpm smoke`, `doctor` → `migrate` → `doctor` and a Comic Easel fixture import (then the same import again, which created nothing) passed on an `astro dev` site, and the template built for Cloudflare and ran under `wrangler dev`.

- **Worker entry.** The template's `src/worker.ts` now re-exports `EmDashWorker` as the default export (EmDash #5152). Only that form lets a scheduled publish purge Workers Cache. To run your own scheduled work, extend `EmDashWorker`, handle your cron expression in `scheduled(controller)` and pass the others to `super.scheduled(controller)`; `withEmDashRuntime()` from `emdash/middleware` works there. EmDash's own tasks run on every cron expression.
- **Section 1 (comments).** No migration touches `_emdash_comments`; the only new one is `099_editorial_comments`, with tables of its own. Comments still can't be imported or cache-cleared through an API. The public list answers 404 for drafts, scheduled and trashed entries (#5090); the smoke test reads a published comic and passes. `comment:beforeCreate` keeps only `authorName`, `authorEmail`, `body` and `metadata` from a handler (#5119); the kit doesn't use the hook. For IPv6 commenters the stored `ipHash` now covers the /64 network.
- **Section 2 (navigation index).** Still no multi-field indexes in the schema API, content tables are still `ec_<collection>`, and `doctor` found the index after `migrate`.
- **Section 3 (REST).** `SCOPE_RULES` and the `auth.json` format are unchanged. Writes that address an entry by a slug that more than one locale uses now fail with `AMBIGUOUS_LOCALE` (#5107); the CLI publishes, schedules and assigns terms by ID, so it isn't affected.
- **Section 4 (site address).** On-demand pages no longer need a build-time address for resized images (#4701); see section 4.
- **Image URLs.** Image and file `src`, `url` and `previewUrl` values must use `http:` or `https:`, or be paths without a scheme (#5115). The seed's `$media.url` values are `https:` URLs.
- **Raw plugin routes.** A raw route can't answer a non-`GET` request with a redirect that repeats it (307 or 308, or 301 or 302 for anything but `POST`); EmDash answers 500 (c5877be). The kit has no raw routes, and `emdash-notify`'s unsubscribe link answers `GET` with 303.
- **Dev-only behaviour.** The dev bypass, the console email provider and `/_emdash/api/dev/*` now need `astro dev` itself; a build with `NODE_ENV` unset no longer gets them (69a77ad). The smoke test doesn't use them.
- **Editorial comments.** New staff review threads, in tables of their own (`_emdash_editorial_*`), not reader comments. Nothing to change.
