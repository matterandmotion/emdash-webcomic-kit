# EmDash upgrades

The kit does a few things outside EmDash's public APIs, because EmDash has no API for them yet. An EmDash update can break each one quietly. This page lists them and what to check before an update is merged. Renovate's `emdash` pull request links here.

When a workaround is added or retired, update this page in the same commit.

## Before merging an EmDash update

1. Read EmDash's release notes for every version in the jump (`packages/core/CHANGELOG.md` in `emdash-cms/emdash`). Look for anything that touches the items below.
2. Let CI run `pnpm check` and `pnpm smoke`. The smoke test covers the comments workaround.
3. Go through each item below and make the changes it calls for before merging, not after.
4. If the update changes something the shared packages rely on, check `emdash-plugins` too (its `docs/architecture.md` §14 lists the facts P1–P18 they're built on).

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

**Check on each update.**
- Can the schema API declare multi-field indexes now? If so, declare the index there and retire the SQL from `migrate`, `doctor` and the series profile.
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

**What we do.** EmDash only lets Astro resize its images when it knows the site's address while the site is built (`image.remotePatterns`). The Cloudflare adapter copies the wrangler config's `vars` into the build environment too late for that, so the template's `astro.config.mjs` reads `EMDASH_SITE_URL` from `vars` itself, with wrangler's `unstable_readConfig`, and passes it to EmDash as `siteUrl`.

**Check on each update** (EmDash, `@astrojs/cloudflare` or wrangler):
- Does EmDash read the address at run time now, or does the adapter load `vars` before integrations run? Then the template can drop `wranglerVar()`.
- Does wrangler still export `unstable_readConfig` with the same arguments? A Cloudflare build fails if it doesn't.
- After deploying, check that a comic page's `<img>` has a `srcset` pointing at `/_image`.

## Per-version notes

### 1.7.0 (released 2026-12-01, not adopted yet; the kit is on 1.6.0)

- **Worker entry.** Scheduled Workers Cache purges need the named `EmDashWorker` entrypoint as the site's default export (EmDash #5152). The template's `src/worker.ts` still uses the object form with `createScheduledHandler()`. That form still works, but scheduled purges won't run until the template extends `EmDashWorker`.
- **Public comments.** `GET /_emdash/api/comments/:collection/:contentId` answers 404 for unpublished entries (#5090). The smoke test uses a published comic, so it should still pass.
- **Comment hooks.** `comment:beforeCreate` now ignores changes to anything except `authorName`, `authorEmail`, `body` and `metadata` (#5119). The kit doesn't use the hook.
- **Image URLs.** Image `src` and `url` values must use `http:` or `https:`, or be paths without a scheme. The seed's `$media.url` values are `https:` URLs.
- **Raw plugin routes.** They can no longer return redirects that repeat a non-`GET` request (c5877be). `emdash-series`' navigation route returns JSON, so it shouldn't be affected. Check it in `emdash-plugins`.
- **Editorial comments.** These are new staff review threads in separate tables (`_emdash_editorial_*`), not reader comments. Nothing to change.
