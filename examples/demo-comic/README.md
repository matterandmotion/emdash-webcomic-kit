# Demo comic

Two short demo series, *The Lighthouse* and *Night Shift*, used by the template's seed, tests and demo site. The artwork is drawn by `generate.mjs` (simple panels and captions) and dedicated to the public domain under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).

The Lighthouse #5 is a vertical (webtoon-style) episode split into two segments, to exercise tall-image handling.

```
node examples/demo-comic/generate.mjs   # writes templates/webcomic/seed/media/*.png
```

The seed doesn't read these files from disk, because a site on Cloudflare Workers can't. It downloads them from this repository on GitHub, pinned to the commit that last changed them (`raw.githubusercontent.com/matterandmotion/emdash-webcomic-kit/<commit>/templates/webcomic/seed/media/…`). After regenerating, commit and push the images, then put that commit in every image URL in `templates/webcomic/seed/seed.json`. A CLI test checks that each URL names a file that's in the folder.
