# @matterandmotion/emdash-comics

Comic tools for [EmDash CMS](https://github.com/emdash-cms/emdash) sites: reader components (stacked, vertical strips, paged, right to left), keyboard and swipe navigation, archives, chapters, cast, content warnings, a soft age gate, Portable Text blocks for embedding comics and characters, and searchable transcripts. Part of the [EmDash webcomic kit](https://github.com/matterandmotion/emdash-webcomic-kit).

> **Status: pre-release (0.x).** Components and props may change between minor versions. The bulk uploader (many comics at once) is coming next.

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

Options (`comics({ … })`): `collection` (default `comics`), `pagesField` (`pages`), `transcriptField` (`transcript_text`). The block renderers read the `comics` and `cast` collections and link comics as `/<series>/<slug>`.

## Admin widgets

Field editors for the comic form. A schema field opts in with `widget` (in the seed or through the schema API):

| Widget | For | Does |
|---|---|---|
| `mm-comics:comic-pages` | the `pages` repeater | Add many pages at once (pick or drop files, added in name order); images taller than 4000 px are split into equal segments in the browser before upload; reorder, remove, and edit each page's alt text, hover text and transcript. Uses the admin's own uploader, so it works with local storage and R2. |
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

### Long strips

EmDash doesn't transform images taller than 4000 px, so store long vertical strips as segments of at most 4000 px, one per page, and use the `vertical` layout to show them edge to edge.

## Content model

The comics collection needs a `pages` repeater with `image`, `alt`, `transcript` and `hovertext`, and a text `transcript_text` field. The webcomic template's seed has the full model.

## License

MIT © Matter & Motion
