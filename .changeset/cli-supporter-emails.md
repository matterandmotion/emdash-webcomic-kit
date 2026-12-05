---
"@matterandmotion/emdash-webcomic-cli": minor
---

`doctor` has a "Supporter emails" check for sites that email supporters when a comic opens to them early (`supporterEmails()` from `emdash-notify`, plugin `mm-supporter-emails`): it warns when `emdash-releases`, `emdash-payments` or `emdash-notify` is missing, and when the site has no address (`EMDASH_SITE_URL`, or the Site URL in Settings → General) for the links in those emails. Its plugin check lists `mm-supporter-emails` as optional.
