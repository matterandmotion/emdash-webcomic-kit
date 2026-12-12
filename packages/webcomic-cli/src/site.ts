/**
 * A small client for the EmDash REST API (`/_emdash/api`), covering the calls
 * the CLI makes. Requests carry an API token, or on a local dev server a
 * session from EmDash's dev bypass. Writes add the headers EmDash's CSRF check
 * and Astro's origin check expect.
 */

export interface SiteOptions {
	/** The site's address, e.g. `https://mycomic.example`. */
	url: string;
	/** An API token (`ec_pat_…`) or OAuth access token (`ec_oat_…`). */
	token?: string | undefined;
	/** Extra headers for every request, e.g. Cloudflare Access service tokens. */
	headers?: Record<string, string> | undefined;
	/** Sign in through EmDash's dev bypass (local `astro dev` only). */
	devBypass?: boolean | undefined;
	fetch?: typeof fetch | undefined;
}

export class SiteError extends Error {
	constructor(
		message: string,
		readonly status: number,
		readonly code: string,
	) {
		super(message);
		this.name = "SiteError";
	}
}

export interface SiteUser {
	id: string;
	email: string;
	name: string | null;
	role: number;
}

/** EmDash roles; schema and plugin changes need an administrator. */
export const ADMIN_ROLE = 50;

export interface SiteCollection {
	slug: string;
	label: string;
	labelSingular?: string;
	group?: string | null;
}

export interface SiteField {
	slug: string;
	label: string;
	type: string;
	required?: boolean;
	indexed?: boolean;
	searchable?: boolean;
	widget?: string;
	validation?: Record<string, unknown> | null;
}

export interface SiteCollectionWithFields extends SiteCollection {
	fields: SiteField[];
}

export interface SiteTaxonomy {
	name: string;
	label: string;
	labelSingular?: string;
	hierarchical: boolean;
	collections: string[];
}

export interface SitePlugin {
	id: string;
	name?: string;
	version?: string;
	enabled: boolean;
	status?: string;
	hasSettings?: boolean;
}

export interface SettingField {
	type: string;
	label?: string;
	default?: unknown;
	options?: Array<{ value: string; label?: string }>;
}

export interface PluginSettings {
	schema: Record<string, SettingField>;
	/** Current values; a setting that was never saved shows its default. */
	values: Record<string, unknown>;
}

export interface ContentSummary {
	id: string;
	slug: string | null;
	status: string;
	data?: Record<string, unknown>;
}

/** A media item as the upload route returns it. */
export interface MediaItem {
	id: string;
	filename: string;
	mimeType: string;
	url?: string;
	storageKey?: string;
	width?: number | null;
	height?: number | null;
	alt?: string | null;
	blurhash?: string | null;
	dominantColor?: string | null;
	provider?: string;
	meta?: Record<string, unknown> | null;
}

export interface SiteTerm {
	id: string;
	slug: string;
	label: string;
	children?: SiteTerm[];
}

export interface FieldInput {
	slug: string;
	label: string;
	type: string;
	required?: boolean | undefined;
	indexed?: boolean | undefined;
	searchable?: boolean | undefined;
	widget?: string | undefined;
	validation?: Record<string, unknown> | null | undefined;
}

export interface CollectionInput {
	slug: string;
	label: string;
	labelSingular?: string | undefined;
}

export interface TaxonomyInput {
	name: string;
	label: string;
	labelSingular?: string | undefined;
	hierarchical?: boolean | undefined;
	collections: string[];
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Whether a URL points at this machine. */
export function isLocalUrl(url: string): boolean {
	try {
		return LOCAL_HOSTS.has(new URL(url).hostname);
	} catch {
		return false;
	}
}

function errorMessage(body: unknown): { code?: string; message?: string } {
	if (!body || typeof body !== "object") return {};
	const error = (body as { error?: unknown }).error;
	if (!error || typeof error !== "object") return {};
	const { code, message } = error as { code?: unknown; message?: unknown };
	return {
		...(typeof code === "string" ? { code } : {}),
		...(typeof message === "string" ? { message } : {}),
	};
}

export class Site {
	readonly url: string;
	readonly #token: string | undefined;
	readonly #headers: Record<string, string>;
	readonly #devBypass: boolean;
	readonly #fetch: typeof fetch;
	#cookie: string | null = null;
	#signingIn: Promise<void> | null = null;

	constructor(options: SiteOptions) {
		const url = new URL(options.url);
		this.url = `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
		this.#token = options.token;
		this.#headers = { ...options.headers };
		this.#devBypass = !options.token && options.devBypass === true;
		this.#fetch = options.fetch ?? globalThis.fetch;
	}

	/** How requests are signed in, for messages. */
	get auth(): "token" | "dev-bypass" | "none" {
		if (this.#token) return "token";
		return this.#devBypass ? "dev-bypass" : "none";
	}

	async #signIn(): Promise<void> {
		const response = await this.#fetch(`${this.url}/_emdash/api/auth/dev-bypass`, {
			redirect: "manual",
			headers: this.#headers,
		});
		await response.body?.cancel();
		if (response.status === 409) {
			throw new SiteError(
				`${this.url} isn't set up yet. Open ${this.url}/_emdash/admin to finish setup.`,
				409,
				"SETUP_REQUIRED",
			);
		}
		const cookies = response.headers
			.getSetCookie()
			.map((cookie) => cookie.split(";")[0]?.trim())
			.filter((cookie): cookie is string => Boolean(cookie));
		if (response.status >= 400 || cookies.length === 0) {
			throw new SiteError(
				"Couldn't sign in with the dev bypass, which only works on a local `astro dev` server. Pass --token or set EMDASH_TOKEN.",
				response.status,
				"DEV_BYPASS_FAILED",
			);
		}
		this.#cookie = cookies.join("; ");
	}

	async #ensureSignedIn(): Promise<void> {
		if (!this.#devBypass || this.#cookie) return;
		this.#signingIn ??= this.#signIn().finally(() => {
			this.#signingIn = null;
		});
		await this.#signingIn;
	}

	/** Calls an API route (path relative to `/_emdash/api`) and returns its `data`. */
	async request<T>(method: string, path: string, body?: unknown): Promise<T> {
		await this.#ensureSignedIn();
		const headers: Record<string, string> = { Accept: "application/json", ...this.#headers };
		if (this.#token) headers.Authorization = `Bearer ${this.#token}`;
		if (this.#cookie) headers.Cookie = this.#cookie;
		if (method !== "GET" && method !== "HEAD") {
			headers["X-EmDash-Request"] = "1";
			headers.Origin = new URL(this.url).origin;
		}
		const form = body instanceof FormData;
		if (body !== undefined && !form) headers["Content-Type"] = "application/json";

		const response = await this.#fetch(`${this.url}/_emdash/api/${path}`, {
			method,
			headers,
			redirect: "manual",
			...(body === undefined ? {} : { body: form ? body : JSON.stringify(body) }),
		});
		const text = await response.text();
		let json: unknown;
		try {
			json = text ? JSON.parse(text) : undefined;
		} catch {
			json = undefined;
		}
		if (!response.ok) {
			const { code, message } = errorMessage(json);
			throw new SiteError(
				message ?? `${method} ${path} returned ${response.status}`,
				response.status,
				code ?? `HTTP_${response.status}`,
			);
		}
		if (json === undefined || typeof json !== "object" || json === null) {
			throw new SiteError(
				`${method} ${path} didn't return JSON. Is ${this.url} an EmDash site?`,
				response.status,
				"NOT_JSON",
			);
		}
		return ("data" in json ? (json as { data: unknown }).data : json) as T;
	}

	me(): Promise<SiteUser> {
		return this.request("GET", "auth/me");
	}

	async collections(): Promise<SiteCollection[]> {
		return (await this.request<{ items: SiteCollection[] }>("GET", "schema/collections")).items;
	}

	/** A collection with its fields, or null when it doesn't exist. */
	async collection(slug: string): Promise<SiteCollectionWithFields | null> {
		try {
			const data = await this.request<{ item: SiteCollectionWithFields }>(
				"GET",
				`schema/collections/${encodeURIComponent(slug)}?includeFields=true`,
			);
			return { ...data.item, fields: data.item.fields ?? [] };
		} catch (error) {
			if (error instanceof SiteError && error.status === 404) return null;
			throw error;
		}
	}

	async createCollection(input: CollectionInput): Promise<void> {
		await this.request("POST", "schema/collections", input);
	}

	async createField(collection: string, input: FieldInput): Promise<void> {
		await this.request(
			"POST",
			`schema/collections/${encodeURIComponent(collection)}/fields`,
			input,
		);
	}

	async updateField(
		collection: string,
		field: string,
		changes: { indexed?: boolean; searchable?: boolean },
	): Promise<void> {
		await this.request(
			"PUT",
			`schema/collections/${encodeURIComponent(collection)}/fields/${encodeURIComponent(field)}`,
			changes,
		);
	}

	async taxonomies(): Promise<SiteTaxonomy[]> {
		return (await this.request<{ taxonomies: SiteTaxonomy[] }>("GET", "taxonomies")).taxonomies;
	}

	async createTaxonomy(input: TaxonomyInput): Promise<void> {
		await this.request("POST", "taxonomies", input);
	}

	async updateTaxonomy(name: string, changes: { collections: string[] }): Promise<void> {
		await this.request("PUT", `taxonomies/${encodeURIComponent(name)}`, changes);
	}

	async plugins(): Promise<SitePlugin[]> {
		return (await this.request<{ items: SitePlugin[] }>("GET", "admin/plugins")).items;
	}

	/** The IDs of the sign-in providers the site has registered (`authProviders`). */
	async authProviders(): Promise<string[]> {
		const mode = await this.request<{ providers?: Array<{ id?: unknown }> }>("GET", "auth/mode");
		return (mode.providers ?? [])
			.map((provider) => provider.id)
			.filter((id): id is string => typeof id === "string");
	}

	/** Whether the site can send email (an email provider, such as SMTP, is set up). */
	async emailAvailable(): Promise<boolean> {
		const settings = await this.request<{ available?: unknown }>("GET", "settings/email");
		return settings.available === true;
	}

	/**
	 * The site's chosen address: the deployment's (`siteUrl`, `EMDASH_SITE_URL`
	 * or `SITE_URL`), else the **Site URL** in Settings → General; null when
	 * neither is set. EmDash uses it for links in emails and from plugins.
	 */
	async siteOrigin(): Promise<string | null> {
		const domain = await this.request<{ siteOrigin?: unknown }>("GET", "settings/domain");
		return typeof domain.siteOrigin === "string" && domain.siteOrigin ? domain.siteOrigin : null;
	}

	/**
	 * Whether the site answers through Cloudflare (a `cf-ray` header on
	 * EmDash's public health route): on Workers, or a server behind
	 * Cloudflare's proxy. False for a server answering by itself or behind
	 * another proxy.
	 */
	async servedByCloudflare(): Promise<boolean> {
		const response = await this.#fetch(`${this.url}/_emdash/api/health`, {
			headers: this.#headers,
			redirect: "manual",
		});
		await response.body?.cancel();
		return response.headers.has("cf-ray");
	}

	/** Calls a plugin's route (`POST /_emdash/api/plugins/<id>/<route>`) and returns its data. */
	pluginRoute<T>(id: string, route: string, body: Record<string, unknown> = {}): Promise<T> {
		return this.request("POST", `plugins/${encodeURIComponent(id)}/${route}`, body);
	}

	pluginSettings(id: string): Promise<PluginSettings> {
		return this.request("GET", `admin/plugins/${encodeURIComponent(id)}/settings`);
	}

	async updatePluginSettings(id: string, values: Record<string, unknown>): Promise<void> {
		await this.request("PUT", `admin/plugins/${encodeURIComponent(id)}/settings`, { values });
	}

	/** One page of a collection's entries (any status), or of its trash. */
	list(
		collection: string,
		options: { limit?: number; cursor?: string; trash?: boolean } = {},
	): Promise<{ items: ContentSummary[]; nextCursor?: string }> {
		const query = new URLSearchParams({ limit: String(options.limit ?? 100) });
		if (options.cursor) query.set("cursor", options.cursor);
		const trash = options.trash ? "/trash" : "";
		return this.request("GET", `content/${encodeURIComponent(collection)}${trash}?${query}`);
	}

	/** Every entry in a collection, or in its trash. */
	async listAll(collection: string, options: { trash?: boolean } = {}): Promise<ContentSummary[]> {
		const items: ContentSummary[] = [];
		let cursor: string | undefined;
		do {
			const page = await this.list(collection, { ...options, ...(cursor ? { cursor } : {}) });
			items.push(...page.items);
			cursor = page.nextCursor;
		} while (cursor);
		return items;
	}

	/** An entry by ID or slug, or null. */
	async getContent(collection: string, idOrSlug: string): Promise<ContentSummary | null> {
		try {
			const data = await this.request<{ item: ContentSummary }>(
				"GET",
				`content/${encodeURIComponent(collection)}/${encodeURIComponent(idOrSlug)}`,
			);
			return data.item;
		} catch (error) {
			if (error instanceof SiteError && error.status === 404) return null;
			throw error;
		}
	}

	/** Creates a draft. */
	async createContent(
		collection: string,
		input: { slug: string; data: Record<string, unknown> },
	): Promise<ContentSummary> {
		const data = await this.request<{ item: ContentSummary }>(
			"POST",
			`content/${encodeURIComponent(collection)}`,
			input,
		);
		return data.item;
	}

	/** Publishes an entry, backdated to `publishedAt` when given. */
	async publishContent(collection: string, id: string, publishedAt?: string): Promise<void> {
		await this.request(
			"POST",
			`content/${encodeURIComponent(collection)}/${encodeURIComponent(id)}/publish`,
			publishedAt ? { publishedAt } : {},
		);
	}

	async scheduleContent(collection: string, id: string, scheduledAt: string): Promise<void> {
		await this.request(
			"POST",
			`content/${encodeURIComponent(collection)}/${encodeURIComponent(id)}/schedule`,
			{ scheduledAt },
		);
	}

	async uploadMedia(
		bytes: Uint8Array,
		filename: string,
		mimeType: string,
		alt?: string,
	): Promise<MediaItem> {
		const form = new FormData();
		form.append("file", new Blob([new Uint8Array(bytes)], { type: mimeType }), filename);
		if (alt) form.append("alt", alt);
		return (await this.request<{ item: MediaItem }>("POST", "media", form)).item;
	}

	/** A taxonomy's terms, flattened. */
	async terms(taxonomy: string): Promise<SiteTerm[]> {
		const data = await this.request<{ terms: SiteTerm[] }>(
			"GET",
			`taxonomies/${encodeURIComponent(taxonomy)}/terms`,
		);
		const flat: SiteTerm[] = [];
		const walk = (terms: SiteTerm[]) => {
			for (const term of terms) {
				flat.push(term);
				if (term.children?.length) walk(term.children);
			}
		};
		walk(data.terms ?? []);
		return flat;
	}

	async createTerm(taxonomy: string, input: { slug: string; label: string }): Promise<SiteTerm> {
		const data = await this.request<{ term: SiteTerm }>(
			"POST",
			`taxonomies/${encodeURIComponent(taxonomy)}/terms`,
			input,
		);
		return data.term;
	}

	async setTerms(
		collection: string,
		id: string,
		taxonomy: string,
		termIds: string[],
	): Promise<void> {
		await this.request(
			"POST",
			`content/${encodeURIComponent(collection)}/${encodeURIComponent(id)}/terms/${encodeURIComponent(taxonomy)}`,
			{ termIds },
		);
	}

	/** Adds a 301 redirect. Returns false when one from `source` already exists. */
	async createRedirect(input: {
		source: string;
		destination: string;
		groupName?: string;
	}): Promise<boolean> {
		try {
			await this.request("POST", "redirects", { ...input, type: 301 });
			return true;
		} catch (error) {
			if (error instanceof SiteError && error.status === 409) return false;
			throw error;
		}
	}
}
