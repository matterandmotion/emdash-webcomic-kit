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
	content: Map<string, Array<{ id: string; slug: string; status: string }>>;
	/** Every request, as "METHOD path". */
	log: string[];
	/** Headers of the last request. */
	lastHeaders: Headers | null;
	/** Token the site accepts; requests without it get 401. */
	token: string;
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
		log: [],
		lastHeaders: null,
		token: "ec_pat_test",
	};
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
		if (headers.get("Authorization") !== `Bearer ${state.token}`) {
			return fail(401, "UNAUTHORIZED", "Authentication required");
		}
		if (method !== "GET" && headers.get("X-EmDash-Request") !== "1") {
			return fail(403, "CSRF", "Missing X-EmDash-Request");
		}
		const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
		const parts = path.split("/").map(decodeURIComponent);

		if (path === "auth/me") return ok(state.user);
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
		if (parts[0] === "content") {
			if (!state.collections.has(parts[1] ?? "")) return fail(404, "NOT_FOUND", "No collection");
			return ok({ items: state.content.get(parts[1] ?? "") ?? [] });
		}
		return fail(404, "NOT_FOUND", `No route ${path}`);
	}) as typeof fetch;

	return Object.assign(state, { fetch: fakeFetch });
}
