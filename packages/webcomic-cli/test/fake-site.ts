import { readFileSync } from "node:fs";
import type {
	PluginSettings,
	SiteCollectionWithFields,
	SiteField,
	SitePlugin,
	SiteTaxonomy,
	SiteUser,
} from "../src/site.js";

/**
 * An in-memory stand-in for the parts of EmDash's REST API the CLI uses,
 * served through a `fetch` function. It starts from the template's seed.
 */

export const SEED_PATH = new URL("../../../templates/webcomic/seed/seed.json", import.meta.url);

interface Seed {
	collections: Array<SiteCollectionWithFields>;
	taxonomies: Array<SiteTaxonomy & { terms?: unknown }>;
}

export function readSeed(): Seed {
	return JSON.parse(readFileSync(SEED_PATH, "utf8")) as Seed;
}

export interface FakeSiteState {
	user: SiteUser;
	plugins: SitePlugin[];
	collections: Map<string, SiteCollectionWithFields>;
	taxonomies: SiteTaxonomy[];
	settings: Map<string, PluginSettings>;
	content: Map<string, FakeEntry[]>;
	media: Array<{ id: string; filename: string; mimeType: string; size: number; alt: string }>;
	terms: Map<string, Array<{ id: string; slug: string; label: string }>>;
	redirects: Array<{ source: string; destination: string; groupName?: string }>;
	/** Every request, as "METHOD path". */
	log: string[];
	/** Headers of the last request. */
	lastHeaders: Headers | null;
	/** Token the site accepts; requests without it get 401. */
	token: string;
	/** emdash-payments' tiers (slugs), when it's installed. */
	tiers: Array<{ slug: string; name: string; rank: number }>;
	/** emdash-payments' overview problems. */
	paymentProblems: string[];
	/** Registered sign-in providers (`auth/mode`). */
	authProviders: string[];
	/** Whether the site can send email (`settings/email`). */
	emailAvailable: boolean;
	/** The site's chosen address (`settings/domain`), or null when none is set. */
	siteOrigin: string | null;
	/** Whether responses come through Cloudflare (a `cf-ray` header). */
	cloudflare: boolean;
}

export interface FakeEntry {
	id: string;
	slug: string;
	status: string;
	data?: Record<string, unknown>;
	publishedAt?: string;
	scheduledAt?: string;
	trashed?: boolean;
	terms?: Record<string, string[]>;
}

export const SERIES_SETTINGS_SCHEMA = {
	collections: { type: "string", default: "" },
	seriesField: { type: "string", default: "series" },
	numberField: { type: "string", default: "number" },
	seriesCollection: { type: "string", default: "series" },
	schemaProfile: {
		type: "select",
		default: "creative-work",
		options: [
			{ value: "creative-work" },
			{ value: "book" },
			{ value: "podcast" },
			{ value: "periodical-art" },
		],
	},
	reservedSlugs: { type: "string", default: "" },
};

export const RELEASES_SETTINGS_SCHEMA = {
	collections: { type: "string", default: "" },
	seriesField: { type: "string", default: "series" },
	seriesCollection: { type: "string", default: "series" },
	defaultTier: { type: "string", default: "" },
	timeZone: { type: "string", default: "UTC" },
};

export function createFakeSite(
	options: { plugins?: string[]; role?: number } = {},
): FakeSiteState & { fetch: typeof fetch } {
	const seed = readSeed();
	const state: FakeSiteState = {
		user: { id: "u1", email: "admin@example.test", name: "Admin", role: options.role ?? 50 },
		plugins: (options.plugins ?? ["mm-comics"]).map((id) => ({
			id,
			enabled: true,
			status: "active",
		})),
		collections: new Map(
			seed.collections.map((collection) => [
				collection.slug,
				structuredClone({ ...collection, fields: collection.fields }),
			]),
		),
		taxonomies: seed.taxonomies.map(({ terms: _terms, ...taxonomy }) => structuredClone(taxonomy)),
		settings: new Map(),
		content: new Map([["series", [{ id: "s1", slug: "lighthouse", status: "published" }]]]),
		media: [],
		terms: new Map(),
		redirects: [],
		log: [],
		lastHeaders: null,
		token: "ec_pat_test",
		tiers: [],
		paymentProblems: [],
		authProviders: (options.plugins ?? []).includes("mm-readers") ? ["readers"] : [],
		emailAvailable: true,
		siteOrigin: "https://comic.example",
		cloudflare: false,
	};
	if (state.plugins.some((plugin) => plugin.id === "mm-releases")) {
		state.settings.set("mm-releases", {
			schema: structuredClone(RELEASES_SETTINGS_SCHEMA),
			values: Object.fromEntries(
				Object.entries(RELEASES_SETTINGS_SCHEMA).map(([key, field]) => [key, field.default]),
			),
		});
	}
	if (state.plugins.some((plugin) => plugin.id === "mm-series")) {
		state.settings.set("mm-series", {
			schema: structuredClone(SERIES_SETTINGS_SCHEMA),
			values: Object.fromEntries(
				Object.entries(SERIES_SETTINGS_SCHEMA).map(([key, field]) => [key, field.default]),
			),
		});
	}

	const json = (status: number, body: unknown) =>
		new Response(JSON.stringify(body), {
			status,
			headers: { "Content-Type": "application/json" },
		});
	const ok = (data: unknown, status = 200) => json(status, { success: true, data });
	const fail = (status: number, code: string, message: string) =>
		json(status, { error: { code, message } });

	const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
		const url = new URL(typeof input === "string" ? input : input.toString());
		const method = init?.method ?? "GET";
		const headers = new Headers(init?.headers);
		state.lastHeaders = headers;
		const path = url.pathname.replace(/^\/_emdash\/api\//, "");
		state.log.push(`${method} ${path}`);
		// Public, like EmDash's: no sign-in needed.
		if (path === "health" && method === "GET") {
			return new Response(JSON.stringify({ success: true, data: { product: "emdash" } }), {
				headers: {
					"Content-Type": "application/json",
					...(state.cloudflare ? { "cf-ray": "8f0000000000abcd-LHR" } : {}),
				},
			});
		}
		if (headers.get("Authorization") !== `Bearer ${state.token}`) {
			return fail(401, "UNAUTHORIZED", "Authentication required");
		}
		if (method !== "GET" && headers.get("X-EmDash-Request") !== "1") {
			return fail(403, "CSRF", "Missing X-EmDash-Request");
		}
		const form = init?.body instanceof FormData ? init.body : null;
		const body =
			init?.body && !form ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
		const parts = url.pathname
			.replace(/^\/_emdash\/api\//, "")
			.split("/")
			.map(decodeURIComponent);
		let nextId = state.log.length;
		const id = (prefix: string) =>
			`${prefix}${String(++nextId).padStart(6, "0")}${Math.random().toString(36).slice(2, 8)}`;

		if (path === "media" && method === "POST" && form) {
			const file = form.get("file") as File;
			const item = {
				id: id("M"),
				filename: file.name,
				mimeType: file.type,
				size: file.size,
				alt: String(form.get("alt") ?? ""),
				storageKey: `${file.name}`,
				width: 800,
				height: 1000,
				url: `/_emdash/api/media/file/${file.name}`,
			};
			state.media.push(item);
			return ok({ item }, 201);
		}
		if (path === "redirects" && method === "POST") {
			if (state.redirects.some((r) => r.source === body.source)) {
				return fail(409, "CONFLICT", "A redirect already exists");
			}
			state.redirects.push(body as { source: string; destination: string });
			return ok({ id: id("R"), ...body }, 201);
		}
		if (parts[0] === "taxonomies" && parts[2] === "terms") {
			const name = parts[1] ?? "";
			const list = state.terms.get(name) ?? [];
			state.terms.set(name, list);
			if (method === "POST") {
				const term = { id: id("T"), slug: String(body.slug), label: String(body.label) };
				list.push(term);
				return ok({ term }, 201);
			}
			return ok({ terms: list.map((term) => ({ ...term, children: [] })) });
		}
		if (parts[0] === "content" && parts.length >= 2) {
			const collection = parts[1] ?? "";
			if (!state.collections.has(collection)) return fail(404, "NOT_FOUND", "No collection");
			const entries = state.content.get(collection) ?? [];
			state.content.set(collection, entries);
			if (parts.length === 2 && method === "GET") {
				return ok({ items: entries.filter((entry) => !entry.trashed) });
			}
			if (parts[2] === "trash" && parts.length === 3) {
				return ok({ items: entries.filter((entry) => entry.trashed) });
			}
			if (parts.length === 2 && method === "POST") {
				if (entries.some((entry) => entry.slug === body.slug)) {
					return fail(409, "SLUG_CONFLICT", "Slug taken");
				}
				const entry: FakeEntry = {
					id: id("E"),
					slug: String(body.slug),
					status: "draft",
					data: body.data as Record<string, unknown>,
				};
				entries.push(entry);
				return ok({ item: entry }, 201);
			}
			const entry = entries.find((e) => e.id === parts[2] || e.slug === parts[2]);
			if (!entry || entry.trashed) return fail(404, "NOT_FOUND", "No entry");
			if (parts.length === 3) return ok({ item: entry });
			if (parts[3] === "publish") {
				entry.status = "published";
				if (typeof body.publishedAt === "string") entry.publishedAt = body.publishedAt;
				return ok({ item: entry });
			}
			if (parts[3] === "schedule") {
				entry.status = "scheduled";
				entry.scheduledAt = String(body.scheduledAt);
				return ok({ item: entry });
			}
			if (parts[3] === "terms") {
				entry.terms = { ...entry.terms, [parts[4] ?? ""]: body.termIds as string[] };
				return ok({ terms: [] });
			}
		}

		if (path === "auth/me") return ok(state.user);
		if (path === "auth/mode") {
			return ok({
				authMode: "passkey",
				providers: state.authProviders.map((id) => ({ id, label: id })),
			});
		}
		if (path === "settings/domain" && method === "GET") {
			return ok({ configuredUrl: state.siteOrigin, siteOrigin: state.siteOrigin });
		}
		if (path === "settings/email" && method === "GET") {
			return ok({ available: state.emailAvailable, providers: [] });
		}
		if (parts[0] === "plugins" && parts[1] === "mm-payments" && method === "POST") {
			if (!state.plugins.some((plugin) => plugin.id === "mm-payments")) {
				return fail(404, "NOT_FOUND", "Plugin not found");
			}
			const route = parts.slice(2).join("/");
			if (route === "tiers/list") return ok({ tiers: state.tiers });
			if (route === "overview") return ok({ problems: state.paymentProblems, tiers: state.tiers });
			if (route === "tiers/save") {
				const tier = { slug: String(body.slug), name: String(body.name), rank: Number(body.rank) };
				state.tiers = [...state.tiers.filter((t) => t.slug !== tier.slug), tier];
				return ok({ ok: true, tier });
			}
		}
		if (path === "admin/plugins") return ok({ items: state.plugins });
		if (parts[0] === "admin" && parts[1] === "plugins" && parts[3] === "settings") {
			const settings = state.settings.get(parts[2] ?? "");
			if (!settings) return fail(404, "NOT_FOUND", "Plugin not found");
			if (method === "PUT") {
				for (const [key, value] of Object.entries(body.values as Record<string, unknown>)) {
					if (!(key in settings.schema))
						return fail(400, "VALIDATION_ERROR", `Unknown setting "${key}"`);
					settings.values[key] = value;
				}
			}
			return ok(settings);
		}
		if (parts[0] === "schema" && parts[1] === "collections") {
			if (parts.length === 2 && method === "POST") {
				const slug = String(body.slug);
				state.collections.set(slug, {
					slug,
					label: String(body.label),
					fields: [],
				});
				return ok({ item: state.collections.get(slug) }, 201);
			}
			const collection = state.collections.get(parts[2] ?? "");
			if (!collection) return fail(404, "NOT_FOUND", "Collection not found");
			if (parts.length === 3) return ok({ item: collection });
			if (parts[3] === "fields" && parts.length === 4 && method === "POST") {
				collection.fields.push(body as unknown as SiteField);
				return ok({ item: body }, 201);
			}
			const field = collection.fields.find((f) => f.slug === parts[4]);
			if (!field) return fail(404, "NOT_FOUND", "Field not found");
			if (method === "PUT") Object.assign(field, body);
			return ok({ item: field });
		}
		if (parts[0] === "taxonomies") {
			if (parts.length === 1 && method === "GET") return ok({ taxonomies: state.taxonomies });
			if (parts.length === 1 && method === "POST") {
				state.taxonomies.push(body as unknown as SiteTaxonomy);
				return ok({ taxonomy: body }, 201);
			}
			const taxonomy = state.taxonomies.find((t) => t.name === parts[1]);
			if (!taxonomy) return fail(404, "NOT_FOUND", "Taxonomy not found");
			Object.assign(taxonomy, body);
			return ok({ taxonomy });
		}
		return fail(404, "NOT_FOUND", `No route ${path}`);
	}) as typeof fetch;

	return Object.assign(state, { fetch: fakeFetch });
}
