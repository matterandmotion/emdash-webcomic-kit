import { type Change, type Conflict, planSchema, planSettings, planTaxonomies } from "./plan.js";
import { RELEASES_PLUGIN_ID } from "./releases.js";
import {
	DEFAULT_KIT,
	desiredSchema,
	desiredTaxonomies,
	KIT_PLUGINS,
	type KitOptions,
	reservedRoutes,
	settingRules,
} from "./requirements.js";
import {
	type PluginSettings,
	type Site,
	type SiteCollectionWithFields,
	SiteError,
	type SitePlugin,
	type SiteTaxonomy,
	type SiteUser,
} from "./site.js";

/**
 * Reads everything the checks and the migration plan need from a site. Each
 * part records its own failure, so one missing permission doesn't stop the
 * rest from being checked.
 */

export type Part<T> = { ok: true; value: T } | { ok: false; error: string };

export interface SiteState {
	user: SiteUser;
	plugins: Part<SitePlugin[]>;
	collections: Part<Map<string, SiteCollectionWithFields | null>>;
	taxonomies: Part<SiteTaxonomy[]>;
	/** Settings of installed kit plugins that the kit has rules for. */
	settings: Map<string, Part<PluginSettings>>;
}

/** A readable reason for a failed request. */
export function explain(error: unknown): string {
	if (error instanceof SiteError) {
		if (error.code === "INSUFFICIENT_SCOPE") {
			return `${error.message}. Use a token with the admin scope.`;
		}
		if (error.status === 401) return "Not signed in. Pass --token, or run `npx emdash login`.";
		if (error.status === 403) return `Not allowed: ${error.message}`;
		return error.message;
	}
	if (error instanceof TypeError && error.message === "fetch failed") {
		const cause = (error as { cause?: { code?: string } }).cause;
		return `Couldn't reach the site${cause?.code ? ` (${cause.code})` : ""}. Is it running?`;
	}
	return error instanceof Error ? error.message : String(error);
}

async function part<T>(read: () => Promise<T>): Promise<Part<T>> {
	try {
		return { ok: true, value: await read() };
	} catch (error) {
		return { ok: false, error: explain(error) };
	}
}

/** Signs in and reads the site's state. Throws when the site can't be reached or signed in to. */
export async function readSiteState(
	site: Site,
	routes: readonly string[],
	kit: KitOptions = DEFAULT_KIT,
): Promise<SiteState> {
	const user = await site.me();
	const plugins = await part(() => site.plugins());
	const collections = await part(async () => {
		const map = new Map<string, SiteCollectionWithFields | null>();
		for (const definition of desiredSchema(kit)) {
			map.set(definition.slug, await site.collection(definition.slug));
		}
		return map;
	});
	const taxonomies = await part(() => site.taxonomies());
	const settings = new Map<string, Part<PluginSettings>>();
	if (plugins.ok) {
		const withRules = new Set(settingRules(routes, kit).map((rule) => rule.plugin));
		for (const plugin of plugins.value) {
			if (withRules.has(plugin.id)) {
				settings.set(plugin.id, await part(() => site.pluginSettings(plugin.id)));
			}
		}
	}
	return { user, plugins, collections, taxonomies, settings };
}

export interface SitePlan {
	/** Whether the site installs emdash-releases, so the release profile is planned too. */
	releases: boolean;
	/** Top-level paths no series may take: the site's own and its plugins'. */
	reserved: string[];
	schema: Part<{ changes: Change[]; conflicts: Conflict[] }>;
	taxonomies: Part<Change[]>;
	settings: Map<string, Part<Change[]>>;
}

export function planSite(
	state: SiteState,
	routes: readonly string[],
	kit: KitOptions = DEFAULT_KIT,
): SitePlan {
	// Installed is enough: a disabled plugin still needs its fields once it's enabled.
	const releases =
		state.plugins.ok && state.plugins.value.some((plugin) => plugin.id === RELEASES_PLUGIN_ID);
	const desired = desiredSchema(kit, { releases });
	const schema: SitePlan["schema"] = state.collections.ok
		? { ok: true, value: planSchema(desired, [...state.collections.value.values()]) }
		: state.collections;
	const taxonomies: SitePlan["taxonomies"] = state.taxonomies.ok
		? { ok: true, value: planTaxonomies(desiredTaxonomies(kit), state.taxonomies.value) }
		: state.taxonomies;
	const reserved = reservedRoutes(routes, installedPlugins(state));
	const rules = settingRules(reserved, kit);
	const settings = new Map<string, Part<Change[]>>();
	for (const [plugin, current] of state.settings) {
		settings.set(
			plugin,
			current.ok ? { ok: true, value: planSettings(rules, plugin, current.value) } : current,
		);
	}
	return { releases, reserved, schema, taxonomies, settings };
}

/** Every plugin installed on the site, enabled or not. */
export function installedPlugins(state: SiteState): Set<string> {
	return new Set(state.plugins.ok ? state.plugins.value.map((plugin) => plugin.id) : []);
}

/** The kit plugins installed and active on the site. */
export function activePlugins(plugins: readonly SitePlugin[]): Set<string> {
	const kit = new Set(KIT_PLUGINS.map((plugin) => plugin.id));
	return new Set(
		plugins
			.filter((plugin) => kit.has(plugin.id) && plugin.enabled && plugin.status !== "error")
			.map((plugin) => plugin.id),
	);
}
