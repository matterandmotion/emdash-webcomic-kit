# Webcomic template

Starter site for a webcomic on EmDash CMS: the content model, a demo comic, and the comic reader, archive and admin tools from [`@matterandmotion/emdash-comics`](../../packages/comics/README.md), with reader accounts, bookmarks and "continue reading", and supporters: a support page (tiers, tips and products), early access, an email when a comic opens to them, a private feed of it, and, if you want, comments for supporters only. In the admin, the comic collections and the **Bulk upload** page share a **Comics** folder in the sidebar.

## Setting up a site

In order; each step links to the section with the details.

1. **Run it locally** with the demo comic ([Run it](#run-it)), or go straight to a build for [Cloudflare or Node](#builds).
2. **Encryption key.** Set `EMDASH_ENCRYPTION_KEY` before you save any key or password in the admin (Stripe, Patreon, Ko-fi, Resend, SMTP, Turnstile): EmDash encrypts them with it. Generate one with `npx emdash secrets generate`; on Cloudflare it's a Worker secret (`wrangler secret put EMDASH_ENCRYPTION_KEY`). Keep a copy with your backups: losing it loses every saved secret.
3. **The site's address**, `EMDASH_SITE_URL` ([Your site's address](#your-sites-address)): image resizing on Cloudflare and the links in every email need it.
4. **Email** ([Email updates](#email-updates)): EmDash's SMTP settings or Resend. Sign-in links, supporter emails and email updates all need it. On Cloudflare, redeploy after saving the email settings.
5. **`pnpm migrate`, then `pnpm doctor`** ([Setup checks](#setup-checks)): fields, taxonomies, plugin settings, the reserved series slugs, the supporter tiers early access asks for, and the navigation index; then a check of everything the kit expects.
6. **Reader accounts** ([Reader accounts and early access](#reader-accounts-and-early-access)): who may sign up, Turnstile and the hourly cap on sign-in emails, in **Plugins → Readers**.
7. **Payments** ([Support and membership](#support-and-membership)): connect Stripe, Patreon or Ko-fi as the [payments README](https://github.com/matterandmotion/emdash-plugins/tree/main/packages/payments) explains (for Patreon, read [Connecting Patreon](#support-and-membership) first: a client only for this site, all four values, and an alert email), give each tier a Stripe price or Patreon tier in **Payments → Tiers**, and add your Patreon and Ko-fi page addresses if you have them.
8. **Early access** per series: **Early access (days)** and **Early access tier** on the series ([Reader accounts and early access](#reader-accounts-and-early-access)).
9. **Supporter emails** go out on their own once email and the site's address are set ([Supporter emails](#supporter-emails)).
10. **Optional:** guest checkout with Turnstile, supporter-only comments, Resend's bounce webhook ([Support and membership](#support-and-membership), [Email updates](#email-updates)).
11. **Deploy** ([Builds](#builds)); on your own server, read [Running on Node](#running-on-node) first: without a trusted proxy header, per-visitor limits don't work.
12. **Check it**: `pnpm doctor --url https://mycomic.example` against the deployed site (with `--token`, or after `npx emdash login`; see [Setup checks](#setup-checks)). `pnpm smoke` and `pnpm leaks` ([Tests](#tests)) check the kit itself on a fresh build.

## Run it

```
pnpm install                                        # at the repo root
pnpm --filter @matterandmotion/webcomic-template dev
```

On a fresh database, open `/_emdash/admin` and run setup with **Include sample content** to load the demo comic.

## Plugins

`astro.config.mjs` installs eight plugins, all in-process, and notify's supporter-email task (below):

| Plugin | Gives the site |
|---|---|
| [`emdash-comics`](../../packages/comics/README.md) | The comic page editor, bulk upload, comic blocks and searchable transcripts |
| [`emdash-series`](https://github.com/matterandmotion/emdash-plugins/tree/main/packages/series) | Comic numbers, first/previous/next/latest links, and structured data naming each comic's series and number |
| [`emdash-notify`](https://github.com/matterandmotion/emdash-plugins/tree/main/packages/notify) | Email updates for new comics, and emails to supporters when a comic opens to them early |
| [`emdash-engagement`](https://github.com/matterandmotion/emdash-plugins/tree/main/packages/engagement) | Likes and view counts on each comic |
| [`emdash-releases`](https://github.com/matterandmotion/emdash-plugins/tree/main/packages/releases) | Release schedules and hiatus per series, early access for supporters, and the release slots **Bulk upload** schedules into |
| [`emdash-payments`](https://github.com/matterandmotion/emdash-plugins/tree/main/packages/payments) | Supporter tiers (Stripe, Patreon, Ko-fi), tips and products, and the check behind early access: does this reader hold the tier? Also the support page's and account page's components, private feed tokens and supporter-only comments |
| [`emdash-readers`](https://github.com/matterandmotion/emdash-plugins/tree/main/packages/readers) | Reader accounts: sign-in by emailed link, the `/sign-in` and `/account` pages, account export and deletion, and the reader guard in `src/middleware.ts` |
| [`emdash-bookmarks`](https://github.com/matterandmotion/emdash-plugins/tree/main/packages/bookmarks) | Readers' bookmarks, reading progress and follows: the buttons on comic and series pages, "continue reading", and the lists on `/account` |

`@emdash-cms/auth` is listed because `emdash-readers` needs it.

The feeds come from [`emdash-feeds`](https://github.com/matterandmotion/emdash-plugins/tree/main/packages/feeds), a library rather than a plugin. Run `pnpm migrate` once the site is up: it fills in the settings these plugins need (below).

## Pages

| Path | What it shows |
|---|---|
| `/` | The latest comic, the series list and recent news |
| `/<series>` | A series, with its posting schedule, a hiatus banner or a countdown to the next comic, its comics grouped by chapter, ways to follow it, and where the reader left off |
| `/<series>/<slug>` | One comic: pages, first/previous/next/latest, likes and views, bookmark and follow buttons, transcript, notes and comments |
| `/comic/<slug>` | Redirects (301) to `/<series>/<slug>`. EmDash builds permalinks from this pattern. A published comic's ID works too (302), for "continue reading". |
| `/archive` | Every series and comic |
| `/feed.xml` | RSS feed of new comics from every series, with each comic's thumbnail or first page |
| `/<series>/feed.xml` | RSS feed of one series |
| `/subscribe` | Email updates: every new comic, or one series (`?series=<slug>` preselects it) |
| `/subscribe/confirm`, `/subscribe/manage` | Where the links in those emails lead |
| `/sitemap.xml` | Canonical URLs (replaces EmDash's default sitemap) |
| `/early` | What supporters can read now. Signed-out visitors get a sign-in link; readers without the tier see how many comics are waiting, not which |
| `/early/<series>/<slug>` | A comic in early access, for readers who hold its tier. Everyone else gets the same "for supporters" page whatever the address (`emdash-payments`' `Locked`: a support link, and a sign-in link when signed out), with nothing about the comic: not its title, series, tier or dates, nor whether it exists, so a guessed address confirms nothing. After release it redirects to `/<series>/<slug>` |
| `/support` | Becoming a supporter: each tier with its button (Stripe Checkout, monthly or yearly), a tip jar, products, links to your Patreon and Ko-fi pages, and the supporter wall (see "Support and membership") |
| `/feed/supporters.xml?token=…` | A supporter's private RSS feed of the comics they can read early (see "Support and membership") |
| `/account/emails/confirm` | Where the link that adds another email address to an account leads |
| `/account` | The reader's account (`src/pages/account.astro`, built on `emdash-readers`' `AccountShell`): where they left off in each series, their bookmarks, the series they follow, their display name (for comments), their membership (with Stripe's billing portal), the other email addresses they pay with, their private feed, "Your data" (export and delete) and sign-out |
| `/sign-in`, `/sign-out`, `/account/export`, `/account/delete` | Reader accounts (`emdash-readers`), in the site's layout (`src/layouts/Reader.astro`) |
| `/posts`, `/pages/<slug>`, `/rss.xml`, `/search` | News, pages, the news feed and search, from EmDash's blog template |

Every page advertises the comic and news feeds; series and comic pages add their series' feed.

**Series slugs.** Series live at `/<series>`, so a series can't take the name of one of the site's own top-level pages (`archive`, `early`, `feed`, `feed.xml`, `subscribe`, `support`, …) or the reader pages (`account`, `sign-in`, `sign-out`). `pnpm migrate` lists them in `emdash-series`' **Reserved series slugs** setting, and the plugin refuses to publish a series that uses one. Run it again after adding a top-level page.

## Reader accounts and early access

Readers sign in at `/sign-in` with a link sent to their email address; the first link creates their account (an EmDash Subscriber). The header's account icon leads to `/account`, or to `/sign-in` when nobody is signed in. Sign-in needs the site's email, as for email updates below; on `astro dev` the links go to the terminal. Who may sign up, Turnstile and the hourly cap on sign-in emails are the **Readers** plugin's settings in the admin. Disabling that plugin turns reader sign-in off: `/sign-in` says so and no link is sent or used until it's enabled again, while readers already signed in keep their account pages (export, deletion, sign-out).

A comic gets early access when it's **scheduled** and its series has **Early access (days)**: `emdash-releases` opens it to supporters that many days before its release, and it stays out of every public page, feed and search until then. Supporters read it at `/early/<series>/<slug>`. Who is a supporter is up to `emdash-payments`: a reader holds a tier through a Stripe subscription, a Patreon or Ko-fi membership, and the series' **Early access tier** (the demo's The Lighthouse asks for `supporter`, seven days early) names the tier it needs.

**Your first tier.** Tiers live in `emdash-payments`, not in the content, so a fresh site has none, and nobody can read early until one exists. On a site with no tiers, `pnpm migrate` creates every tier a series asks for (here `supporter`), with no price. Then give it a way in: connect Stripe or Patreon as the [payments README](https://github.com/matterandmotion/emdash-plugins/tree/main/packages/payments) explains, and add the tier's Stripe price or Patreon tier to it. `pnpm doctor` lists what's still missing.

**More tiers.** A reader's best tier opens everything ranked at or below it, so where a new tier goes matters: once payments has tiers, add new ones yourself in **Payments → Tiers** and choose their rank. `pnpm migrate` doesn't create them then (it lists them under "To do by hand"), and `pnpm doctor` warns about any tier a series asks for that doesn't exist yet: until it does, nobody can read those comics early.

**The reader guard.** Readers are EmDash users, and EmDash lets every user list the media library, images of unreleased comics included. `src/middleware.ts` calls `readerGuard()`, which keeps reader accounts out of the media API, MCP and the admin (pages still show published images). `pnpm doctor` fails if it's missing.

**Bookmarks and "continue reading".** Comic pages have **Bookmark** and **Follow series** buttons, series pages a **Follow series** button and a "Continue reading" line, and the home page a "Continue reading" list of the series the reader is part-way through. Opening a comic's page records it as the place to continue that series from. These pages are cached and the same for everyone, so the buttons start unpressed and `src/scripts/reading.ts` loads the reader's state in the browser (`emdash-bookmarks`' browser script). Signed-out visitors' bookmarks, follows and places are kept in their browser and move to their account the first time they load a page signed in. `/account` lists them from the server, with buttons to remove them. Following a series keeps it in that list; email updates are `/subscribe`'s.

**Caching.** Public pages are cached (in memory on Node, Cloudflare's cache on Workers) for a few minutes; EmDash clears them when their content changes. Each one says so by calling `cachePublic()` from `src/lib/cache.ts`. Pages that differ per reader (`/early`, the reader pages, `/subscribe`, `/support`, the private feed) send `Cache-Control: private, no-store` and never call it: the cache keeps one copy per address for everyone, and only anonymous visits are stored. A cached page is the anonymous one, so signed-in readers see it too: keep personal touches off cached pages, or load them in the browser.

## Support and membership

`emdash-payments` keeps the tiers, products and tips; set it up (Stripe, Patreon, Ko-fi) as its [README](https://github.com/matterandmotion/emdash-plugins/tree/main/packages/payments) explains. The template's pages use its components, styled from the design tokens in `src/styles/payments.css`:

- **`/support`** lists the tiers with a **Support as …** button each (Stripe Checkout; a monthly or yearly choice when a tier has both prices; Stripe's billing portal for readers who already pay through Stripe; nothing to buy for a tier the reader holds another way). Visitors who aren't signed in pay as guests, or sign in when guest checkout is off. Once Stripe is set up it also has a tip jar (payments' tip settings) and a **Buy** button per product (payments' `BuyButton`). Payments' default return addresses already match: back to `/account?support=thanks`, which thanks the reader, or to `/support` when they cancel. The footer links to the page.
- **Connecting Patreon.** Follow payments' [Setting up Patreon](https://github.com/matterandmotion/emdash-plugins/tree/main/packages/payments#setting-up-patreon). What matters most:
  - Create a Patreon API client **only for this site**: don't log in to anything with it, and don't paste its tokens into another tool or plugin.
  - Copy **all four** values from it into **Plugins → Payments**: client ID, client secret, creator's access token and creator's refresh token. With all four, the plugin renews the token by itself before it expires (about monthly).
  - **Never press "Refresh token"** on Patreon's client page: that spends the token pair the plugin keeps. The one exception is reconnecting after the plugin says the connection broke (the payments README says how).
  - Fill in **Alert email**, and set up the site's email (step 4): if the connection breaks, the plugin emails you at most once a day until it's fixed. Meanwhile Patreon supporters keep the access they had for up to 14 days, so nobody is locked out while you reconnect.
  - The Payments overview's **Patreon** tab shows the token's state, when it expires and the last error, with **Renew now**.
- **Patreon and Ko-fi.** Enter the addresses of your Patreon and Ko-fi pages in payments' settings (**Plugins → Payments**: **Your Patreon page** and **Your Ko-fi page**, `https://` only); `/support` links to each one that's set.
- **Guest checkout and Turnstile.** With a Turnstile secret key in payments' settings, guest checkouts need Cloudflare's Turnstile widget: put the matching site key (public) in `TURNSTILE_SITE_KEY` in `src/lib/support.ts`, and the buttons on `/support` show the widget to visitors who aren't signed in. Without a site key there, they ask those visitors to sign in instead of paying as guests.
- **The supporter wall.** With payments' **Supporter wall** on, `/support` thanks the latest public Ko-fi supporters (names and messages, as text).
- **`/account`** adds **Membership** (the reader's tiers, where they pay and when it renews or ends, **Manage billing** for Stripe, links for Patreon and Ko-fi), **Email addresses** (other addresses they pay with, such as their Patreon email: each is confirmed through a link to `/account/emails/confirm`, and only then counts) and **Private feed** (below).
- **The locked panel.** Readers without access to a comic in early access see payments' `Locked` panel: **Become a supporter** and, signed out, **Sign in**. It doesn't name the comic's tier, which would tell them something about a comic they can't see.

**Private feed.** Supporters follow early access in their feed reader at `/feed/supporters.xml?token=…`: **Show my feed address** on `/account` makes their token, **Get a new address** replaces it (the old one stops working at once) and **Turn off** deletes it. The feed lists the comics in early access the supporter's tier opens now, linking to `/early/<series>/<slug>`, and nothing to anyone else: a missing, wrong, replaced or deleted token, or a membership that ended, gets the same `404`. It's never cached, and the token works only while its owner is a supporter. Readers without a tier see what it's for instead.

**Supporter-only comments (off by default).** To let only supporters comment on comics, set payments' **Supporter-only comments** to `comics` (in the admin, **Plugins → Payments**; add `posts` for news), and optionally **Tier needed to comment** to a tier's slug. The plugin then refuses comments there from anyone but supporters and staff (Contributors and up), within 30 seconds. Comic pages are cached, so the page only says that the rule is on, and the browser shows supporters the form, other readers a **Become a supporter** link and visitors a **Sign in** link (`src/components/Discussion.astro`, `src/lib/comments.ts`). Cached comic pages catch up with a changed setting within about five minutes.

**Comments and display names.** EmDash posts a signed-in reader's comment under their account's name, and readers choose that name when they first sign in or on `/account` (`emdash-readers`' **Display name** section). On every page with comments, a signed-in reader sees who they comment as instead of name and email fields; a reader without a name gets a **Choose a display name** link to `/account`, which brings them back to the comments once it's saved.

## Supporter emails

When a comic opens to supporters early, `emdash-notify` emails the readers who hold its tier, once each: its title and a link to `/early/<series>/<slug>`, nothing of the comic itself. `supporterEmails({ earlyPath: "/early/{series}/{slug}" })` in `astro.config.mjs` adds the task (plugin `mm-supporter-emails`), which runs on EmDash's own cron every five minutes, on Node and on Cloudflare alike. It needs:

- **the site's address**, for the links (below). `pnpm doctor` warns without it;
- **sending set up** as for email updates (above);
- `emdash-payments`' **Supporter emails** setting on (the default). Readers opt out from the link in each email, which leaves their email updates alone.

The first run only notes the time, so turning this on never emails about comics that opened before.

## Email updates

Readers subscribe at `/subscribe` and confirm by email; every email links to a page where they can unsubscribe. `pnpm migrate` has already set notify's **Collections** to `comics`. To send the emails, pick one:

- **The site's own email (SMTP)**, for a small list. Set up EmDash's email settings with your email provider's SMTP details (port 587 or 465), in the admin or with `EMAIL_SMTP_*` variables. Notify uses it when no Resend key is set. It sends up to 10 emails a minute (fewer when the mail server is slow), and the emails have no one-click unsubscribe button in mail apps or automatic bounce handling.
- **[Resend](https://resend.com)**, for a larger list. Verify your sending domain and create an API key, then under **Plugins → Notify** enter the key and a from address on that domain. It sends up to 600 emails a minute, with one-click unsubscribe and bounce handling.

Either way, set `EMDASH_ENCRYPTION_KEY` first (a Worker secret on Cloudflare) if you save a password or API key in the admin: EmDash encrypts it with that key. Keep a copy with your backups.

Until one is set up, the form answers that email updates aren't set up yet.

**On Cloudflare, redeploy after saving the site's email settings.** Each running copy of the site reads which email provider to use when it starts, and saving the settings only updates the copy that handled the save, so until the others restart some requests still find no email set up. A redeploy restarts them all. Comics are sent by a task that runs every minute: on Cloudflare that's the cron trigger in `wrangler.jsonc`. The plugin's README covers bounces and its other settings.

## Your site's address

Set `EMDASH_SITE_URL` to the site's address (for example `https://mycomic.example`). Links in emails use it. Without it, or the Site URL below, they use the address the site was set up at, if EmDash recorded one, and supporter emails aren't sent at all when there's none.

- **Cloudflare:** in `wrangler.jsonc`'s `vars` (there's a commented line to fill in). EmDash also needs it when the site is built, or images aren't resized; `astro.config.mjs` reads it from there (see "Builds").
- **Node:** in the server's environment when it starts, for example `EMDASH_SITE_URL=https://mycomic.example node ./dist/server/entry.mjs`. EmDash reads it at run time, so one build works at any address.

The admin's **Settings → General → Site URL** works too, when `EMDASH_SITE_URL` isn't set.

## Running on Node

Run the Node build behind a reverse proxy that serves HTTPS (nginx, Caddy, a load balancer, or Cloudflare's proxy), and tell EmDash which header carries the visitor's address:

```
EMDASH_SITE_URL=https://mycomic.example EMDASH_TRUSTED_PROXY_HEADERS=x-forwarded-for node ./dist/server/entry.mjs
```

`EMDASH_TRUSTED_PROXY_HEADERS` lists the headers to read, separated by commas: usually `x-forwarded-for` (nginx, Caddy) or `x-real-ip`, or `cf-connecting-ip` behind Cloudflare's proxy. Without it a Node server can't tell visitors apart, so every limit that counts per visitor's network stops working: `emdash-readers`' limit on sign-in emails, `emdash-payments`' limit on guest checkouts per network, and EmDash's own limits on comments and sign-in. For sign-in emails only two limits are then left: three per address every 15 minutes, and the Readers plugin's **Sign-in emails per hour (whole site)** (`signInEmailsPerHour`, 100 by default; past it, nobody can get a link until the hour is up). A script sending sign-in requests for made-up addresses can use that cap up for everyone, every hour. Set it only to a header your proxy overwrites: visitors can send any header they like, and trusting one the proxy passes through lets them pick their own address. (`trustedProxyHeaders` in `emdash({ … })` in `astro.config.mjs` does the same, fixed at build time.)

On Cloudflare Workers, EmDash reads the address from Cloudflare's own headers, so there's nothing to set. `pnpm doctor --url https://mycomic.example` warns about a site that doesn't answer through Cloudflare when it can't find the setting. It can't see the server's environment, so if the server has it already, run `doctor` with the same variable set.

## Builds

- **Node:** `pnpm build` (SQLite and local media), then run it as "Running on Node" explains.
- **Cloudflare Workers:** `pnpm build:cloudflare` (D1, R2, Worker Loader). Fill in `database_id` in `wrangler.jsonc` first, and add your site's address to `vars` as `EMDASH_SITE_URL` (for example `https://mycomic.example`): EmDash only resizes images when it knows the address while building, and `astro.config.mjs` reads it from there. To build against another wrangler config, one per deployment for example, set `WRANGLER_CONFIG` to its path.

Setup with **Include sample content** downloads the demo comic's images from this repository on GitHub, so the site needs internet access then. On Cloudflare they're stored in R2 like any upload.

## Setup checks

With the site running, `pnpm doctor` checks it's set up the way the kit expects (including the reader guard, sign-in email and early access's tiers), and `pnpm migrate` adds what's missing after you update the kit's packages: fields, taxonomies, plugin settings, supporter tiers early access names, and the index behind comic navigation. Both come from [`@matterandmotion/emdash-webcomic-cli`](../../packages/webcomic-cli/README.md); add `--url` and `--token` for a deployed site.

## Old links

After `emdash-webcomic import`, old paths such as `/comic/2019/03/the-slug/` redirect through EmDash's redirects. WordPress also used query-string addresses (`/?p=123`, `/?comic=the-slug`), which EmDash's redirects can't match. The import adds those to `src/legacy-redirects.json`, and `src/middleware.ts` redirects them, after the reader guard. Commit the file and deploy after an import.

## Tests

- `pnpm smoke` (at the repo root) builds the site for Node and checks it on a fresh database, including early access for anonymous visitors (one locked page for every address, and the redirect after release, which never follows the address's series), the reader guard with a reader's token, which pages the route cache keeps, the bookmark buttons' markup, the account page signed in (its lists, export, deletion and sign-out), and supporting: `/support` with and without a tier, the account page's membership sections, the email confirmation page, the private feed (tokens, rotation, revocation, `404`s), supporter-only comments turned on and off, a product's buy button with and without Turnstile, and the links to your Patreon and Ko-fi pages.
- `pnpm leaks` (at the repo root, after `pnpm smoke`) runs the leak suite on that build: anonymous visitors, readers and supporters, with sessions and bearer tokens, must never see unpublished comics, posts or their images through any page, feed, sitemap, search, API, MCP or the route cache, while supporters read early access (also through their private feed); with supporter-only comments on, comments from visitors and readers without a tier are refused. See [`e2e/README.md`](../../e2e/README.md).
- `node e2e/early-access.mjs --start` (at the repo root) runs the dev server and goes through a reader's sign-up by email, the reader guard, early access refused (one locked page for every address a reader can't open) and then granted, and the redirect at release, which goes to the comic's own series whatever the address says.

## License

The template code started from EmDash's blog template, © 2026 Cloudflare Inc., MIT (see `LICENSE-emdash-template`). Our changes and the demo comic are MIT and CC0, © Matter & Motion.
