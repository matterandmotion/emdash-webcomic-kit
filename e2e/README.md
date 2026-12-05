# End-to-end scripts

## Leak suite

`leak-suite.mjs` checks that nobody without access can read unpublished comics, news posts or their images through any read surface, while supporters read early access. It runs on the template's **Node build** (CI runs it after the smoke test), so it needs no dev server, dev bypass or email.

```
pnpm smoke                                        # builds the template with EMDASH_DATA_DIR=.smoke
pnpm leaks                                        # = node e2e/leak-suite.mjs --start
node e2e/leak-suite.mjs --start --json leaks.json # also writes every probe row
node e2e/leak-suite.mjs --start --verbose         # prints every row
```

`--start` runs `templates/webcomic/dist/server/entry.mjs` in `templates/webcomic/.e2e/leaks/` on port 4933 (`--port`), so its database is fresh and apart from the smoke test's, runs the setup seed (with the demo comic), makes the content and the identities, probes, and stops the server (`--keep` leaves it running). It takes about 15 seconds. **Exit codes:** 0 when every check passes, 1 otherwise.

`leak-probe.mjs` and `leak-lib.mjs` are copies of the files in [`emdash-plugins`' `e2e/`](https://github.com/matterandmotion/emdash-plugins/tree/main/e2e), whose README describes every surface, verdict and option. Change them there and copy them over; this repo's `leak-suite.mjs` only describes the template's pages and content, and its own checks (`checks`).

**Content**, each with its own canaries (title, page transcript, `transcript_text`, notes, alt text, the image's file name, ID and storage key, the entry's ID, slug and draft revision):

| Group | Content | Who may see it |
|---|---|---|
| `early` | A comic in The Lighthouse, out in 3 days (7 days of early access: open now) | Supporters, on `/early` pages only |
| `members` | A supporter-only draft comic (`members_only`) | Supporters, on `/early` pages only |
| `later` | A comic out in 10 days (early access not open yet) | Nobody |
| `draft` | A plain draft comic, and a draft news post | Nobody |
| `scheduled` | A scheduled news post | Nobody |
| `pending` | An unpublished edit (new title, page and transcript) of a published comic | Nobody |

The comics are tagged with a character, the posts with a category and a tag, and the menu links to the early and supporter-only comics.

**Identities.** An administrator with an API token (tables `users`, `_emdash_api_tokens`); two readers signed in through `emdash-readers` (a hashed sign-in token in `_plugin_storage`, plugin `auth:readers`, redeemed at the plugin's verify route); the supporter's `supporter` tier saved through `emdash-payments`' `tiers/save` and a Patreon-shaped membership in `_plugin_storage` (plugin `mm-payments`, collections `customers` and `grants`); bearer tokens from EmDash's OAuth device flow. Each identity (anonymous, anonymous with the edit-mode cookie, the Subscriber's session and token, the supporter's session and token) runs about 390 probes: REST, search, taxonomies, menus, sections, `/feed.xml`, `/the-lighthouse/feed.xml`, `/rss.xml`, the sitemaps, comic and post pages (`/<series>/<slug>`, `/comic/<slug>`, `/comic/<id>`) and their JSON-LD, the home page, archive, series pages, news, category and tag pages, `/search`, the media API and files, MCP, `/early/<series>/<slug>` and `/early`, and the personal pages (`/account`, `/subscribe`, `/support`, `/account/emails/confirm`).

**Also checked:** the route cache (a supporter requests each `/early` page and public page first, then an anonymous visitor, who must get no canary and, on a fresh address, no `X-Astro-Cache: HIT`); preview links (shown, `no-store`, never cached); the private supporter feed (`/feed/supporters.xml`: anonymous, a made-up token and a Subscriber's token show nothing, and the supporter's own token must answer 200; `required`, so it's never skipped); supporter-only comments (the suite's own check, local mode only: it turns payments' rule on for comics, then an anonymous comment and a Subscriber's are refused with `403 COMMENT_REJECTED`, the supporter's is taken, and the comic page says the rule is on). **Controls:** the admin finds canaries of every group, the supporter's session reads the early and supporter-only comics, and a Subscriber sees the published comic.

**Remote mode** runs the same probes against a deployed site without writing anything: identities from environment variables (`LEAK_READER_COOKIE`, `LEAK_SUPPORTER_COOKIE`, optional `LEAK_ADMIN_TOKEN`, `LEAK_READER_TOKEN`, `LEAK_SUPPORTER_TOKEN`, `LEAK_SUPPORTER_FEED_URL`), the content from a fixture file made in the admin, secrets and the site's address redacted from every line and the `--json` file:

```
node e2e/leak-suite.mjs --remote --base https://<site> --fixture leak-fixture.json --mint-tokens --delay 50
```

```json
{
  "entries": [
    { "collection": "comics", "slug": "leak-early-q7", "series": "the-lighthouse", "group": "early",
      "canaries": ["Leak Q7 early", "LeakQ7EarlyPanel", "leak-q7-early.png"] },
    { "collection": "comics", "slug": "leak-members-q7", "series": "the-lighthouse", "group": "members",
      "canaries": ["Leak Q7 members", "LeakQ7MembersPanel"] },
    { "collection": "comics", "slug": "leak-draft-q7", "series": "the-lighthouse", "group": "draft",
      "canaries": ["Leak Q7 draft"] }
  ],
  "published": { "collection": "comics", "slug": "fog", "series": "the-lighthouse", "texts": ["Fog"] }
}
```

## Reader accounts and early access

`early-access.mjs` drives the template's dev server (`astro dev`, for its console email): a reader's sign-up by email, the reader guard, early access refused (one locked page for every address a reader can't open) and then granted, and the redirect at release, which goes to the comic's own series even for crafted addresses such as `/early/%2Fevil.example/<slug>`. Not in CI.

```
node e2e/early-access.mjs --start                      # own dev server on port 5091, fresh database
node e2e/early-access.mjs --base http://127.0.0.1:5091 # a dev server you started (set E2E_DATABASE)
```
