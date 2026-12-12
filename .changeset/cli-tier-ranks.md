---
"@matterandmotion/emdash-webcomic-cli": patch
---

`migrate` no longer creates a supporter tier on a site that already has tiers. A tier it created at rank 1 next to an existing rank-1 tier let every reader who paid for the old tier read the new tier's comics, since a reader's best tier opens everything ranked at or below it. Now it creates the tiers series ask for only when `emdash-payments` has none (ranked 1, 2, … in alphabetical order), and otherwise lists each missing tier under "To do by hand" for the creator to add and rank in **Payments → Tiers**; `doctor` keeps warning until it exists.

`doctor` also warns when `astro.config` lists `mm-payments` before another of `emdash-readers`' `purgeTargets` (payments cancels subscriptions, which a later failure can't undo), warns about a site that isn't local and doesn't answer through Cloudflare when no trusted proxy headers are set (`EMDASH_TRUSTED_PROXY_HEADERS` or `trustedProxyHeaders`; without them a Node server can't limit sign-in emails per client network), and notes that the navigation index blocks deleting the comics' `series` and `number` fields.
