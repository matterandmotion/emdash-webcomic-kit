# @matterandmotion/emdash-webcomic-cli

Setup checks and migrations for webcomic sites on [EmDash CMS](https://github.com/emdash-cms/emdash), built with the [EmDash webcomic kit](https://github.com/matterandmotion/emdash-webcomic-kit).

- `emdash-webcomic doctor` checks that a site is set up the way the kit's packages expect.
- `emdash-webcomic migrate` adds what they need: fields, taxonomies, plugin settings and a database index. It never deletes, renames or retypes anything.

> **Status: pre-release (0.x).** Importers for WordPress (WXR) and Tapas come next.

## Install

Run it from your site's folder (the one with `astro.config.mjs`), where it can read your config and pages:

```
npm install -D @matterandmotion/emdash-webcomic-cli
npx emdash-webcomic doctor
```

The webcomic template already includes it: run `npm run doctor` and `npm run migrate`.

## Signing in

The CLI talks to your site through EmDash's REST API, and signs in the same way the `emdash` CLI does. It tries, in order:

1. `--token`, then the `EMDASH_TOKEN` environment variable. Create an API token in the admin under **Settings → API Tokens**, with the **admin** scope: `migrate` changes the content model and plugin settings.
2. Your `npx emdash login` for that site, while it's still valid. The CLI only reads the saved login and never changes it. If it has expired, run `npx emdash whoami --url <site>` to renew it.
3. On a local `astro dev` server, EmDash's dev bypass, so nothing is needed.

The site defaults to `EMDASH_URL`, else `http://localhost:4321`. Pass `--url https://mycomic.example` for a deployed site. Sites behind Cloudflare Access take extra headers with `--header "Name: Value"` (repeatable) or `EMDASH_HEADERS`.

## `doctor`

Reads the site and reports each check as passed (✓), to look at (!), failed (✗) or skipped (-). It changes nothing. It checks:

| Check | What it looks at |
|---|---|
| Project | The folder is an Astro project with EmDash 1.6.0 or later |
| Cloudflare config | When there's a `wrangler.jsonc`: D1 bound as `DB` with a `database_id`, R2 bound as `MEDIA`, a cron trigger (for scheduled comics and queued emails), and `EMDASH_SITE_URL` (without it Cloudflare doesn't resize images) |
| Site | It can reach the site and sign in, and as whom |
| Plugins | `mm-comics` is active (required), and `mm-series` (recommended), `mm-notify` and `mm-engagement` |
| Content model | The collections and fields the packages declare, including which must be indexed or searchable |
| Taxonomies | Characters, locations, comic tags and content warnings exist and apply to comics |
| Plugin settings | The settings `migrate` would set (below) |
| Series addresses | No series has the same slug as one of the site's own top-level pages (series live at `/<series>`) |
| Navigation index | The composite index behind first/previous/next/latest links |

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

- **Content model.** The collections and fields declared by `@matterandmotion/emdash-comics/profile` and `@matterandmotion/emdash-series/profile`: it creates missing collections and fields, and makes fields indexed or searchable where the packages need it. A field of the wrong type is reported and left for you to fix in the admin.
- **Taxonomies.** Creates the comic taxonomies, or adds comics to an existing one.
- **Plugin settings**, for installed plugins only. A setting is filled in only when it's still at its default, so your own choices are kept:
  - `mm-series`: structured data as ComicSeries and ComicIssue (`schemaProfile`), the series collection, and `reservedSlugs`, to which it adds every top-level path the site serves (from `src/pages` and `public`, plus `_emdash`) so a series can't take one.
  - `mm-notify`: announce new comics (`collections`).
- **Navigation index.** EmDash indexes fields one at a time, which can't answer "the next comic in this series" without scanning. This index on `(series, number, id)` does. EmDash's API has no way to create it, so the CLI writes it to the database directly:
  - **Node:** the site's SQLite file, `$EMDASH_DATA_DIR/data.db` by default for a local site, or `--database <file>`.
  - **Cloudflare:** the D1 database bound as `DB` in `wrangler.jsonc`, through the project's `wrangler` (`wrangler d1 execute --remote`), or `--d1 <name>`. Add `--local` for wrangler's local copy.
  - Otherwise it prints the SQL to run yourself.

## Options

| Option | |
|---|---|
| `-u, --url <url>` | The site |
| `-t, --token <token>` | API token |
| `-H, --header <header>` | Extra request header, `Name: Value` |
| `-d, --database <file>` | SQLite file, for the navigation index |
| `--d1 <name>` | D1 database, for the navigation index |
| `--local` | Use wrangler's local D1 copy |
| `--dry-run` | `migrate`: list the changes only |
| `-y, --yes` | `migrate`: don't ask |
| `--json` | Print the result as JSON |

## License

MIT © Matter & Motion
