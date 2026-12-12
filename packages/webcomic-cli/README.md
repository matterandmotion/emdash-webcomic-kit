# @matterandmotion/emdash-webcomic-cli

Setup checks, migrations and importers for webcomic sites on [EmDash CMS](https://github.com/emdash-cms/emdash), built with the [EmDash webcomic kit](https://github.com/matterandmotion/emdash-webcomic-kit).

- `emdash-webcomic doctor` checks that a site is set up the way the kit's packages expect.
- `emdash-webcomic migrate` adds what they need: fields, taxonomies, plugin settings and a database index. It never deletes, renames or retypes anything.
- `emdash-webcomic import wordpress` brings comics over from a WordPress site running Comic Easel, ComicPost, Toocheke or Manga+Press.
- `emdash-webcomic import tapas` brings a series over from Tapas, which closes on 31 March 2027.

> **Status: pre-release (0.x).** Commands and options may change between minor versions.

## Install

Run it from your site's folder (the one with `astro.config.mjs`), where it can read your config and pages:

```
npm install -D @matterandmotion/emdash-webcomic-cli
npx emdash-webcomic doctor
```

The webcomic template already includes it: run `npm run doctor` and `npm run migrate`.

## Signing in

The CLI talks to your site through EmDash's REST API, and signs in the same way the `emdash` CLI does. It tries, in order:

1. `--token`, then the `EMDASH_TOKEN` environment variable. Create an API token in the admin under **Settings → API Tokens**, with the **admin** scope: `migrate` changes the content model and plugin settings, and `import` also adds redirects.
2. Your `npx emdash login` for that site, while it's still valid. The CLI only reads the saved login and never changes it. If it has expired, run `npx emdash whoami --url <site>` to renew it.
3. On a local `astro dev` server, EmDash's dev bypass, so nothing is needed.

The site defaults to `EMDASH_URL`, else `http://localhost:4321`. Pass `--url https://mycomic.example` for a deployed site. Sites behind Cloudflare Access take extra headers with `--header "Name: Value"` (repeatable) or `EMDASH_HEADERS`.

## `doctor`

Reads the site and reports each check as passed (✓), to look at (!), failed (✗) or skipped (-). It changes nothing. It checks:

| Check | What it looks at |
|---|---|
| Project | The folder is an Astro project with EmDash 1.6.0 or later |
| Reader guard | When the project installs `emdash-readers`: `src/middleware.ts` imports `readerGuard` from `@matterandmotion/emdash-readers/middleware` and calls it. Without it, reader accounts (Subscribers) can list the whole media library, images of unreleased comics included, so this check fails |
| Cloudflare config | When there's a `wrangler.jsonc`: D1 bound as `DB` with a `database_id`, R2 bound as `MEDIA`, a cron trigger (for scheduled comics and queued emails), and `EMDASH_SITE_URL` (EmDash needs the site's address when the site is built, or Cloudflare doesn't resize images; the webcomic template reads it from `vars`) |
| Site | It can reach the site and sign in, and as whom |
| Plugins | `mm-comics` is active (required), and `mm-series` (recommended), `mm-notify`, `mm-engagement`, `mm-releases`, `mm-payments`, `mm-readers`, `mm-bookmarks` and `mm-supporter-emails` |
| Content model | The collections and fields the packages declare, including which must be indexed or searchable |
| Release fields | When `emdash-releases` is installed: its release profile, on comics (`early_access_at`, `access_tier`, `members_only`) and on series (`early_access_days`, `early_access_tier`, `release_schedule`, `on_hiatus`, `hiatus_until`, `hiatus_note`) |
| Taxonomies | Characters, locations, comic tags and content warnings exist and apply to comics |
| Plugin settings | The settings `migrate` would set (below) |
| Reader sign-in | When `emdash-readers` is installed: its sign-in provider is registered (`authProviders`), and the site can send email, which sign-in links need |
| Account deletion | When readers' `purgeTargets` (in `astro.config`) lists `mm-payments`: it comes last. Deleting an account runs the targets in order and stops at the first that fails, and payments cancels the reader's Stripe subscriptions, which can't be undone, so a target after it that failed would leave the account with its membership gone. Warns otherwise |
| Sign-in limits | When the project installs `emdash-readers` and the site isn't local: either the site answers through Cloudflare (EmDash reads visitors' addresses from Cloudflare's headers), or `astro.config` sets `trustedProxyHeaders`, or doctor's own environment has `EMDASH_TRUSTED_PROXY_HEADERS`. Otherwise it warns: a Node server that isn't told which proxy header to trust can't tell readers' networks apart, so only the per-address limit and the site-wide cap stop a script from using up sign-in emails. doctor can't see the server's environment: run it with the same variable set |
| Early access | When `emdash-releases` or `emdash-payments` is installed: both are, with `emdash-readers`, since readers sign in and payments decides who reads early; every tier a series' early access asks for (`early_access_tier`, or releases' `defaultTier`) exists in payments; and the setup problems payments lists for an administrator, such as a missing key or a tier nobody can get yet. It never reads a key |
| Supporter emails | When the site has `emdash-notify`'s supporter-email task (`supporterEmails()`, plugin `mm-supporter-emails`): `emdash-releases`, `emdash-payments` and `emdash-notify` are installed too, and the site has an address (`EMDASH_SITE_URL`, or the Site URL in Settings → General) for the links in the emails. Without one they go to the address the site was set up at, if EmDash recorded one, or aren't sent |
| Series addresses | No series has the same slug as one of the site's own top-level pages, or a page a plugin adds (series live at `/<series>`) |
| Navigation index | The composite index behind first/previous/next/latest links. While it exists, deleting the comics' `series` or `number` field fails (SQLite won't drop an indexed column); the check says how to drop the index first |

It exits with 1 when a check fails.

## `migrate`

Works out what's missing, lists it, and asks before making any change:

```
$ npx emdash-webcomic migrate
Site: http://localhost:4321, signed in as Dev Admin

Changes:
  1. Add comics.buy_original_url (url)
  2. Use the content_warnings taxonomy on comics
  3. Create the navigation index mm_series_nav_comics in the SQLite file ./data.db

Make these 3 changes to http://localhost:4321? [y/N]
```

`--dry-run` only lists the changes; `--yes` makes them without asking (needed when there's no terminal, as in CI). Changes are made one at a time. If one fails, `migrate` stops and says how far it got; run it again to carry on.

What it changes:

- **Content model.** The collections and fields declared by `@matterandmotion/emdash-comics/profile` and `@matterandmotion/emdash-series/profile`, and, when the site installs `emdash-releases`, its release profile: it creates missing collections and fields, and makes fields indexed or searchable where the packages need it. A field of the wrong type is reported and left for you to fix in the admin.
- **Taxonomies.** Creates the comic taxonomies, or adds comics to an existing one.
- **Plugin settings**, for installed plugins only. A setting is filled in only when it's still at its default, so your own choices are kept:
  - `mm-series`: structured data as ComicSeries and ComicIssue (`schemaProfile`), the series collection, and `reservedSlugs`, to which it adds every top-level path the site serves (from `src/pages` and `public`, plus `_emdash`) and the ones its plugins add (`account`, `sign-in` and `sign-out` with `emdash-readers`, `early` with `emdash-releases`), so a series can't take one.
  - `mm-notify`: announce new comics (`collections`).
  - `mm-releases`: the series collection (`seriesCollection`).
- **Supporter tiers.** When the site installs `emdash-payments` and `emdash-releases` and payments has no tiers yet, it creates each tier that a series' early access asks for (the template's seed asks for `supporter`), with no price, ranked 1, 2, … in alphabetical order. Nobody can get one until you add its Stripe price or Patreon tier in payments, but early access then works without renaming anything. Check the ranks in **Payments → Tiers**: a reader's best tier opens everything ranked at or below it.

  Once payments has tiers, `migrate` creates no more: a new tier at any rank would open its comics to some of your existing supporters (everyone whose tier ranks at or above it) or shut others out, so only you can place it. It lists each missing tier under "To do by hand" instead, and `doctor` keeps warning until you add it in **Payments → Tiers**.
- **Navigation index.** EmDash indexes fields one at a time, which can't answer "the next comic in this series" without scanning. This index on `(series, number, id)` does. EmDash's API has no way to create it, so the CLI writes it to the database directly:
  - **Node:** the site's SQLite file, `$EMDASH_DATA_DIR/data.db` by default for a local site, or `--database <file>`.
  - **Cloudflare:** the D1 database bound as `DB` in `wrangler.jsonc`, through the project's `wrangler` (`wrangler d1 execute --remote`), or `--d1 <name>`. Add `--local` for wrangler's local copy.
  - Otherwise it prints the SQL to run yourself.

## `import wordpress`

Brings a WordPress comic site's comics over from its export file (in WordPress: **Tools → Export → All content**):

```
npx emdash-webcomic import wordpress mycomic.WordPress.2026-12-01.xml --dry-run
npx emdash-webcomic import wordpress mycomic.WordPress.2026-12-01.xml --url https://mycomic.example
```

Run `migrate` first, so the site has the fields and taxonomies the comics go into. `--dry-run` reads the export and shows what it found without touching the site.

What comes across:

| From WordPress | Into the kit |
|---|---|
| Comic posts (`comic`, or `mangapress_comic`) | Comics, numbered by date within their series, with their slugs. Published ones keep their dates; scheduled ones stay scheduled; drafts, pending and private posts become drafts |
| The comic's images: the featured image (Comic Easel, Manga+Press), every attached image in order when Comic Easel's gallery option is on, or the images in the post (Toocheke) | Pages, with each image's alt text from the media library. Images taller than 4000 px are split into equal segments, as the comic pages editor does, and every page keeps its file's fingerprint, so a later bulk upload recognises them |
| Hover text and transcript | The first page's hover text and transcript |
| The post text (Comic Easel, Manga+Press) or Toocheke's blog text | Creator notes |
| Toocheke series posts, Manga+Press series | Series, with their description and cover. Comics without a series go into one named after the site (`--series` and `--series-title` to choose) |
| Chapters, nested ones too | Chapters, numbered in Toocheke's chapter order or by their first comic; a parent chapter, such as a book, becomes the chapter's part |
| Characters, locations, tags; Comic Easel's content warning | The characters, locations, comic tags and content warnings taxonomies |
| Toocheke's buy-print link | The comic's print link |
| Approved and pending comments, with replies | Comments, with their dates and authors. Pingbacks, trackbacks, spam and trash stay behind |
| Old addresses | Redirects from each comic's old path to its new one. Query-string addresses such as `?p=123` can't be redirected that way, so they go into the site's `src/legacy-redirects.json`, which the webcomic template's middleware reads; commit it and deploy. Sites without that file get the list in `.emdash-webcomic/imports/` |

Images come from the old site over HTTP. If it's offline, or to save time, pass a copy of its `wp-content/uploads` folder with `--uploads <folder>`.

Comments are written to the site's database directly, as EmDash's own WordPress import does, because EmDash's API can only add a comment as a new visitor. So, like the navigation index, they need the database: the local SQLite file, or D1 through wrangler (see `migrate`). Without it the comics are imported and comments are left out, with a note. `--no-comments` leaves them out on purpose. Comments are written before their comics are published, because a direct write doesn't clear EmDash's caches. If some can't be written, the comics are still published, and running the command again adds the missing comments.

**Running it again is safe.** Progress is saved after every step in `.emdash-webcomic/imports/` in your site's folder (keep it out of git). If an import stops, or some images couldn't be fetched, run the same command again: it carries on where it stopped and creates nothing twice. Comics whose slug the site already has are skipped and listed.

## `import tapas`

```sh
npx emdash-webcomic import tapas https://tapas.io/series/<name> --dry-run
npx emdash-webcomic import tapas https://tapas.io/series/<name> --confirm-rights
```

Tapas closes on 31 March 2027 and has no export, so this reads the series the way a reader's browser does. Use it for your own series, or one whose creator has given you permission: `--confirm-rights` says you have. `--dry-run` only reads the series page and its episode list.

It works in two steps:

1. **Download.** The series goes into `.emdash-webcomic/imports/tapas-<id>/` in your site's folder: a `series.json`, one JSON file per episode, and the images in `media/`. Requests are spaced a second apart. When Tapas asks for a pause, the download waits and tries again; if Tapas keeps refusing, it stops and the next run carries on. The folder is a copy of your series you can keep after Tapas closes.
2. **Import.** The downloaded series goes into the site the same way a WordPress import does, and running it again is just as safe.

| From Tapas | Into the kit |
|---|---|
| The series | A series, with its description and cover (`--series` and `--series-title` to choose its address and title) |
| Free episodes | Comics with Tapas's episode numbers and publish dates. A locked episode leaves a gap you can fill later with your own files |
| Panels | Pages, in order. Tall ones are split as in a WordPress import. Tapas has no alt text, so add it, or transcripts, afterwards |
| Episode thumbnails | Comic thumbnails |
| The creator's note | Creator notes |
| Tags | Comic tags |
| Comments and replies | Comments, approved, with the reader's Tapas name. Tapas shows comment dates by day, so they're set to noon UTC |
| Episode addresses | A list of each old Tapas address and its new path, for posts telling readers where you've moved |

What stays behind: paid, Wait Until Free and early-access episodes, mature episodes (Tapas only shows them to signed-in readers) and episodes that aren't out yet. The summary counts them. Comments need database access, as in a WordPress import.

## Options

| Option | |
|---|---|
| `-u, --url <url>` | The site |
| `-t, --token <token>` | API token |
| `-H, --header <header>` | Extra request header, `Name: Value` |
| `-d, --database <file>` | SQLite file, for the navigation index |
| `--d1 <name>` | D1 database, for the navigation index |
| `--local` | Use wrangler's local D1 copy |
| `--series <slug>`, `--series-title <title>` | `import`: the series for comics the export doesn't put in one, or for the Tapas series |
| `--source <name>` | `import`: `comic-easel`, `toocheke` or `manga-press`, when detection gets it wrong |
| `--uploads <folder>` | `import`: a copy of the old site's `wp-content/uploads` |
| `--no-comments` | `import`: leave comments out |
| `--confirm-rights` | `import tapas`: you created the series or have its creator's permission |
| `--dry-run` | `migrate`, `import`: show what would happen, change nothing |
| `-y, --yes` | `migrate`, `import`: don't ask |
| `--json` | `doctor`, `migrate`: print the result as JSON |

## License

MIT © Matter & Motion
