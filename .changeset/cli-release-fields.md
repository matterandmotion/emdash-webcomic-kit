---
"@matterandmotion/emdash-webcomic-cli": minor
---

`doctor` and `migrate` know about `emdash-releases`. When a site installs it, `doctor` has a "Release fields" check for its release profile (`early_access_at`, `access_tier` and `members_only` on comics; early-access days and tier, release schedule and hiatus fields on series), and `migrate` adds whichever are missing. `doctor`'s plugin check lists `mm-releases` as optional.
