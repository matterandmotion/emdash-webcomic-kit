// Old query-string addresses from an imported site, such as WordPress's
// /?p=123 and /?comic=the-slug, redirect (301) to their comics.
//
// `emdash-webcomic import` adds them to src/legacy-redirects.json; commit that
// file and deploy. Old paths (/comic/2019/03/the-slug/) go through EmDash's own
// redirects instead, which the import creates as well.

import { defineMiddleware } from "astro:middleware";
import { legacyRedirects } from "@matterandmotion/emdash-comics/astro";
import addresses from "./legacy-redirects.json";

const findRedirect = legacyRedirects(addresses);

export const onRequest = defineMiddleware((context, next) => {
	const { method } = context.request;
	if (method === "GET" || method === "HEAD") {
		const destination = findRedirect(context.url);
		if (destination) return context.redirect(destination, 301);
	}
	return next();
});
