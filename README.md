# EmDash Webcomic Kit

Everything you need to run a webcomic on [EmDash CMS](https://github.com/emdash-cms/emdash): a starter template, a comic reader, archives, email updates, reader accounts, early access, and supporter payments through Stripe, Patreon and Ko-fi. Importers bring your comic over from WordPress (Toocheke, Comic Easel, Webcomic), Tapas and Webtoon.

It's free and open source (MIT). There are no paid tiers.

> **Status: planning.** Nothing is published yet. The design is in [docs/architecture.md](docs/architecture.md), and feedback is welcome in issues.

## What's in the kit

The kit is a set of small packages. Most of them know nothing about comics, so a blog, a web-serial site or a podcast can use any one of them on its own.

| Package | What it does |
|---|---|
| `templates/webcomic` | Starter site: comic reader, archives, series and cast pages, feeds, account and support pages |
| `@matterandmotion/emdash-comics` | Comic page editor with bulk upload, reader components (paged, webtoon, manga), comic blocks |
| `@matterandmotion/emdash-webcomic-cli` | `doctor`, `migrate` and `import` from WordPress, Tapas, Webtoon, ComicFury and more |
| `@matterandmotion/emdash-series` | Series and chapters for any collection: numbering, navigation, structured data |
| `@matterandmotion/emdash-releases` | Release schedules, buffer alerts, hiatus mode, early-access windows |
| `@matterandmotion/emdash-payments` | Stripe, Patreon and Ko-fi; supporter tiers, tips, access checks |
| `@matterandmotion/emdash-readers` | Reader accounts with magic-link sign-in |
| `@matterandmotion/emdash-bookmarks` | Bookmarks, continue reading, follows |
| `@matterandmotion/emdash-notify` | "Email me when there's a new page," per series |
| `@matterandmotion/emdash-engagement` | Likes, views, top lists, reading analytics |
| `@matterandmotion/emdash-feeds` | RSS, Atom and JSON Feed with images, per series, and private supporter feeds |

## Where it runs

- **Cloudflare Workers Paid** with D1 and R2. This is the primary target.
- **Self-hosted Node** with SQLite.

## License

[MIT](LICENSE) © Matter & Motion
