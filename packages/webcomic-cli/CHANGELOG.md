# @matterandmotion/emdash-webcomic-cli

## 0.2.0

### Minor Changes

- 3e16ad9: `doctor` and `migrate` know about reader accounts and early access. `doctor` fails when the project installs `emdash-readers` but `src/middleware.ts` doesn't call `readerGuard()` (without it, reader accounts can list every image in the media library, unreleased comics included), checks that the readers sign-in provider is registered and the site can send email, and has an "Early access" check: `emdash-releases`, `emdash-payments` and `emdash-readers` installed together, every tier a series' early access asks for exists in payments, and the setup problems payments lists (never a key). Its plugin check lists `mm-payments`, `mm-readers` and `mm-bookmarks` as optional. `migrate` adds the pages those plugins serve (`account`, `sign-in`, `sign-out`, `early`) to `emdash-series`' reserved slugs, fills `emdash-releases`' series collection, and creates the supporter tiers series ask for when payments has none yet (no price: add one in payments to make the tier available).
- b25c605: `doctor` and `migrate` know about `emdash-releases`. When a site installs it, `doctor` has a "Release fields" check for its release profile (`early_access_at`, `access_tier` and `members_only` on comics; early-access days and tier, release schedule and hiatus fields on series), and `migrate` adds whichever are missing. `doctor`'s plugin check lists `mm-releases` as optional.
- eb855da: `doctor` has a "Supporter emails" check for sites that email supporters when a comic opens to them early (`supporterEmails()` from `emdash-notify`, plugin `mm-supporter-emails`): it warns when `emdash-releases`, `emdash-payments` or `emdash-notify` is missing, and when the site has no address (`EMDASH_SITE_URL`, or the Site URL in Settings → General) for the links in those emails. Its plugin check lists `mm-supporter-emails` as optional.

### Patch Changes

- 49acbe5: `import wordpress` uses `@emdash-cms/gutenberg-to-portable-text` 1.7.0 or later, which keeps the summary of a Details block that has nested content.
- 4a35ffc: `migrate` no longer creates a supporter tier on a site that already has tiers. A tier it created at rank 1 next to an existing rank-1 tier let every reader who paid for the old tier read the new tier's comics, since a reader's best tier opens everything ranked at or below it. Now it creates the tiers series ask for only when `emdash-payments` has none (ranked 1, 2, … in alphabetical order), and otherwise lists each missing tier under "To do by hand" for the creator to add and rank in **Payments → Tiers**; `doctor` keeps warning until it exists.
  
  `doctor` also warns when `astro.config` lists `mm-payments` before another of `emdash-readers`' `purgeTargets` (payments cancels subscriptions, which a later failure can't undo), warns about a site that isn't local and doesn't answer through Cloudflare when no trusted proxy headers are set (`EMDASH_TRUSTED_PROXY_HEADERS` or `trustedProxyHeaders`; without them a Node server can't limit sign-in emails per client network), and notes that the navigation index blocks deleting the comics' `series` and `number` fields.
- Updated dependencies [4a5cea4]
  - @matterandmotion/emdash-comics@0.2.0

## 0.1.0

### Minor Changes

- 50ff447: First release: `emdash-webcomic doctor` checks a webcomic site's project, Cloudflare config, plugins, content model, taxonomies, plugin settings, series addresses and navigation index; `emdash-webcomic migrate` adds what the kit's packages need (fields, taxonomies, plugin settings and the composite navigation index, on SQLite or D1), asking first and never deleting anything; `emdash-webcomic import wordpress` brings comics over from Comic Easel, ComicPost, Toocheke and Manga+Press exports, with images (tall strips split), chapters, series, characters, tags, comments and redirects (old query-string addresses go into the site's `src/legacy-redirects.json`), and can be run again safely; `emdash-webcomic import tapas` downloads a Tapas series (free episodes, panels, thumbnails, creator notes, tags, comments and replies) into the site's folder and imports it the same way, asking you to confirm you have the rights.

### Patch Changes

- Updated dependencies [4c91d0c]
  - @matterandmotion/emdash-comics@0.1.0
