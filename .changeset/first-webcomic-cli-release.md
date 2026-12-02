---
"@matterandmotion/emdash-webcomic-cli": minor
---

First release: `emdash-webcomic doctor` checks a webcomic site's project, Cloudflare config, plugins, content model, taxonomies, plugin settings, series addresses and navigation index; `emdash-webcomic migrate` adds what the kit's packages need (fields, taxonomies, plugin settings and the composite navigation index, on SQLite or D1), asking first and never deleting anything; `emdash-webcomic import wordpress` brings comics over from Comic Easel, ComicPost, Toocheke and Manga+Press exports, with images (tall strips split), chapters, series, characters, tags, comments and redirects (old query-string addresses go into the site's `src/legacy-redirects.json`), and can be run again safely; `emdash-webcomic import tapas` downloads a Tapas series (free episodes, panels, thumbnails, creator notes, tags, comments and replies) into the site's folder and imports it the same way, asking you to confirm you have the rights.
