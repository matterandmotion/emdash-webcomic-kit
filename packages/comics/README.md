# @matterandmotion/emdash-comics

Comic tools for [EmDash CMS](https://github.com/emdash-cms/emdash) sites: a bulk uploader, a comic page editor, reader components (stacked, vertical strips, paged, right to left), keyboard and swipe navigation, archives, chapters, cast, content warnings, a soft age gate, Portable Text blocks for embedding comics and characters, and searchable transcripts. Part of the [EmDash webcomic kit](https://github.com/matterandmotion/emdash-webcomic-kit).

> **Status: pre-release (0.x).** Components and props may change between minor versions.

```
pnpm add @matterandmotion/emdash-comics
```

```js
// astro.config.mjs
import comics from "@matterandmotion/emdash-comics";

emdash({ database, storage, plugins: [comics()] });
```

It's a native plugin: it runs in-process and can't be sandboxed or installed from the EmDash registry.

## What the plugin does

- **Searchable transcripts.** When a comic's `pages` are saved, it copies each page's transcript into the `transcript_text` field, so search indexes readable text instead of repeater JSON.
- **Portable Text blocks** for posts and pages, in the editor's slash menu under "Comics":
  - **Comic**: a comic's first page (or thumbnail), linked to the comic. Fields: comic slug, optional caption.
  - **Character card**: a cast member's portrait, name and introduction. Field: cast member slug.

Options (`comics({ … })`): `collection` (default `comics`), `pagesField` (`pages`), `transcriptField` (`transcript_text`), `adminGroup` (the sidebar folder for the bulk upload page, default `Comics`). The block renderers read the `comics` and `cast` collections and link comics as `/<series>/<slug>`.

## Bulk upload

An admin page (sidebar: **Comics → Bulk upload**) that turns many images into many comics:

1. **Images.** Pick images or a folder, or drop them. Each image becomes a comic; or images that differ only by a trailing page number become one comic (`ep01-1.png` and `ep01-2.png` make "ep01"); or each folder becomes one comic. Images taller than 4000 px are split into segments when they're uploaded.
2. **Details.** The series and chapter, titles from file names (`012-the-keeper` becomes "The keeper") or the series title and number, and the first number (by default, one after the series' highest).
3. **Publishing.** Save as drafts, publish now, or release on a schedule: a first date and time in the site's timezone, then every few days or on set weekdays. Dates in the past are published with that date (backdated, which needs permission to publish any content); future ones are scheduled. With [`emdash-releases`](https://github.com/matterandmotion/emdash-plugins/tree/main/packages/releases), comics can also go into the series' next release slots (below).
4. **Review.** A table of every comic before anything is created, with editable titles and slugs. Comics that exist already are skipped, so running the same upload again after a failure only adds what's missing. They're recognised by their images first (see fingerprints below), whatever their titles, then by slug. Some images already in a comic, slugs used twice, and slugs held by a comic in the trash are flagged. To create a comic from images that are already in another, type a slug for it.

**Release slots and early access** (with `emdash-releases`). When the site installs `emdash-releases` and the comic collection has its `early_access_at` field, **When** offers **In the series' next release slots**. The series' **Release schedule** (such as `Mon, Thu 09:00`) sets the times. **Reserve** holds the series' next free times for an hour through the plugin's `slots/reserve` route, so no other upload can take them, and the review shows each comic's release time. Creating the comics schedules each one at its slot; **Cancel** lets the slots go (`slots/release`), and so does the end of the upload, for any slot a failed or stopped comic didn't use. Reserving needs an administrator, because the plugin's slot routes do. When a series has **Early access (days)**, the review shows when supporters can read each comic: `emdash-releases` sets each comic's `early_access_at` to its release time minus those days when the comic is scheduled, on a schedule of your own too, so the page doesn't write it (a date written by the page would count as an editor's and stay put if the comic were rescheduled). Without `emdash-releases`, the page schedules as before.

**Fingerprints.** Every page added by the bulk uploader or the pages widget keeps a fingerprint of the file it came from (`sourceHash`: the SHA-1 of the file, in EmDash's media hash format, `sha1:<hex>`). The segments of a split strip all keep the original file's. Comics from before this, or created another way, have none, so only their slugs are checked.

**Recent uploads.** Each upload is recorded in the plugin's storage, with who ran it, for 30 days, so it can be undone from any browser by anyone who can create content. Undo moves a batch's comics to the trash, where they can be restored. Deleting them for good from there frees their slugs for a fresh upload. Whether a batch's comics are still there is read from the content, so restoring or deleting one by hand shows up here too. Uploaded images stay in the media library, even those of a comic that failed to save: EmDash gives back the existing media item when the same file is uploaded again, so an image may belong to another comic, and a retry reuses it.

The page finds its collection from the schema: any collection whose pages field uses the `mm-comics:comic-pages` widget. Series and chapter fields are found by their pickers (or the names `series` and `chapter`), the number field by the name `number`, and their collections from the pickers' `collection` options. Put the comic collections in a sidebar folder named `Comics` (collection `group`) and the page joins them.

## Admin widgets

Field editors for the comic form. A schema field opts in with `widget` (in the seed or through the schema API):

| Widget | For | Does |
|---|---|---|
| `mm-comics:comic-pages` | the `pages` repeater | Add many pages at once (pick or drop files, added in name order); images taller than 4000 px are split into equal segments in the browser before upload; reorder, remove, and edit each page's alt text, hover text and transcript. Each new page keeps its file's fingerprint (`sourceHash`). Uses the admin's own uploader, so it works with local storage and R2. |
| `mm-comics:series` | a series slug field | A dropdown of the series collection's entries (option `collection`, default `series`). |
| `mm-comics:chapter` | a chapter slug field | A dropdown of chapters labelled with their series (options `collection`, default `chapters`, and `seriesCollection`, default `series`). |

```json
{ "slug": "pages", "type": "repeater", "widget": "mm-comics:comic-pages", "validation": { "subFields": [...] } }
```

The site's build bundles the widgets with the admin's React and Kumo, so the package lists `react`, `@cloudflare/kumo` and `@emdash-cms/admin` as peer dependencies (EmDash sites already have them).

## Components

Import them by path:

```astro
---
import ComicReader from "@matterandmotion/emdash-comics/astro/ComicReader.astro";
import ComicNav from "@matterandmotion/emdash-comics/astro/ComicNav.astro";
import Transcript from "@matterandmotion/emdash-comics/astro/Transcript.astro";
---
<ComicReader title={comic.title} pages={comic.pages} direction={series.reading_direction} nextHref={next} />
<ComicNav first={first} previous={previous} next={next} latest={latest} direction={series.reading_direction} />
<Transcript pages={comic.pages} />
```

| Component | Does |
|---|---|
| `ComicReader` | Renders the pages. `layout`: `stack` (default), `vertical` (edge to edge, the default for `direction="vertical"`), or `paged` (one page at a time; click or arrow keys turn pages). `direction="rtl"` flips page order and buttons for manga. Clicking the last page goes to `nextHref`, which is also prefetched. |
| `ComicNav` | First, previous, random, next and latest links. Arrow keys and horizontal swipes on the reader move through the series, flipped for right-to-left comics. |
| `Transcript` | Page-by-page transcript in a collapsible section. |
| `ArchiveGrid` | Thumbnail grid (`items: { href, title, number?, image? }[]`). |
| `ChapterList` | Chapters with their comics. |
| `CastGrid` | Cast members with portraits and introductions. |
| `ContentWarnings` | A warning note, or with `gate` a click-to-show wrapper around the comic (works without JavaScript). |
| `AgeGate` | A soft, client-side age confirmation remembered in the browser. A courtesy, not access control. |

### Animated pages

Cloudflare's image transforms turn animated GIFs into a single frame. The reader, archive grid and comic block detect GIF pages (by MIME type, then filename) and serve the original file without transforms, so they keep moving. `isAnimatedImage()` and `originalMediaUrl()` from `@matterandmotion/emdash-comics/astro` do the same for your own components.

### Old links

`legacyRedirects(map)` from `@matterandmotion/emdash-comics/astro` finds the new path for an old query-string address, such as WordPress's `/?p=123` or `/?comic=the-slug`, which EmDash's redirects can't match. `map` is the `{ "?p=123": "/series/slug" }` object that `emdash-webcomic import` writes. Extra parameters and encoding differences don't stop a match, and entries that point off the site are ignored. The webcomic template's `src/middleware.ts` shows the use.

### Long strips

EmDash doesn't transform images taller than 4000 px, so store long vertical strips as segments of at most 4000 px, one per page, and use the `vertical` layout to show them edge to edge.

## Content model

The comics collection needs a `pages` repeater with `image`, `alt`, `transcript` and `hovertext`, and a text `transcript_text` field. The webcomic template's seed has the full model.

The model is also available as data, for setup tools and templates (plain JavaScript, no build step):

```js
import { comicProfile, comicTaxonomies } from "@matterandmotion/emdash-comics/profile";

comicProfile(); // comics, series, chapters and cast: collection and field definitions
comicTaxonomies(); // characters, locations, comic_tags and content_warnings
```

The definitions match the body of EmDash's schema REST API. Numbering fields come from the serial profile in `@matterandmotion/emdash-series/profile`; merge the two with `mergeDefinitions` from `@matterandmotion/emdash-plugin-toolkit`, this profile first so its editor widgets are kept. [`emdash-webcomic migrate`](../webcomic-cli/README.md) does this for you.

## License

MIT © Matter & Motion
