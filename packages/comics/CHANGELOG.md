# @matterandmotion/emdash-comics

## 0.2.0

### Minor Changes

- 4a5cea4: Bulk upload works with `emdash-releases`. When the site installs it, comics can go into the series' next release slots: the page reserves them through the plugin (held for an hour, so no other upload takes them), shows each comic's release time and, when the series has early access, the time supporters can read it, then schedules each comic at its slot. Cancelling, or the end of the upload, lets unused slots go. Early-access times also show on a schedule of your own. Without `emdash-releases`, scheduling works as before.

## 0.1.1

### Patch Changes

- b5e2bcb: The plugin reports its real version to EmDash (0.1.0 reported 0.0.0).

## 0.1.0

### Minor Changes

- 4c91d0c: First release: searchable transcripts, comic and character-card Portable Text blocks, and reader components (stacked, vertical, paged and right-to-left layouts, keyboard and swipe navigation, archives, chapters, cast, content warnings and a soft age gate), with animated GIF pages served untransformed. Admin widgets edit comic pages (multi-upload, automatic slicing of tall strips, reordering, alt text, hover text and transcripts) and pick series and chapters. A bulk upload page turns many images into many comics: grouped by image, file name or folder, numbered after the series' latest, saved as drafts, published, or released on a schedule (past dates backdated), skipping comics that already exist (recognised by their images, from a fingerprint kept on each page), with batch undo from any browser. The content model is also exported as data (`/profile`) for setup tools, and `legacyRedirects()` lets a site's middleware redirect old query-string addresses such as WordPress's `/?p=123`.
