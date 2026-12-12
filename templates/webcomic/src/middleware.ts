// The site's own middleware. EmDash's runs first, so `locals.user` is already
// set for sessions and bearer tokens.
//
// 1. The reader guard (emdash-readers) keeps reader accounts (Subscribers) out
//    of the admin, the media library API and MCP. Readers only see what is
//    published; the guard stops them listing the images of comics that
//    aren't out yet. `emdash-webcomic doctor` checks that it's here.
// 2. Old query-string addresses from an imported site, such as WordPress's
//    /?p=123 and /?comic=the-slug, redirect (301) to their comics.
//    `emdash-webcomic import` adds them to src/legacy-redirects.json; commit
//    that file and deploy. Old paths (/comic/2019/03/the-slug/) go through
//    EmDash's own redirects instead, which the import creates as well.

import { defineMiddleware, sequence } from "astro:middleware";
import { legacyRedirects } from "@matterandmotion/emdash-comics/astro";
import { readerGuard } from "@matterandmotion/emdash-readers/middleware";
import addresses from "./legacy-redirects.json";

const findRedirect = legacyRedirects(addresses);

const redirects = defineMiddleware((context, next) => {
	const { method } = context.request;
	if (method === "GET" || method === "HEAD") {
		const destination = findRedirect(context.url);
		if (destination) return context.redirect(destination, 301);
	}
	return next();
});

export const onRequest = sequence(readerGuard(), redirects);
