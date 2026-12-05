import type { Database } from "./database.js";
import type { Change, Conflict } from "./plan.js";
import { RELEASES_PLUGIN_ID } from "./releases.js";
import { DEFAULT_KIT, type KitOptions, navigationIndex } from "./requirements.js";
import { ADMIN_ROLE, type Site, type SiteUser } from "./site.js";
import { explain, installedPlugins, planSite, readSiteState } from "./state.js";
import { createTier, planTiers, readSupporterState } from "./supporters.js";

/**
 * `migrate`: brings a site's content model, taxonomies, plugin settings and
 * navigation index up to what the installed kit packages need. Planning only
 * reads; applying makes the changes one at a time, so a failed run can simply
 * be run again.
 */

export interface MigrateInput {
	site: Site;
	routes: readonly string[];
	database: Database | { reason: string };
	kit?: KitOptions;
}

export interface MigratePlan {
	url: string;
	user: SiteUser;
	changes: Change[];
	/** Fields of the wrong type: reported, never changed. */
	conflicts: Conflict[];
	/** Parts of the site that couldn't be read, so weren't planned. */
	skipped: string[];
	/** Steps left for a person, such as SQL to run by hand. */
	manual: string[];
}

export async function planMigrate(input: MigrateInput): Promise<MigratePlan> {
	const kit = input.kit ?? DEFAULT_KIT;
	const state = await readSiteState(input.site, input.routes, kit);
	if (state.user.role < ADMIN_ROLE) {
		throw new Error(
			`${state.user.name ?? state.user.email} isn't an administrator, and changing the content model needs one.`,
		);
	}
	const plan = planSite(state, input.routes, kit);
	const changes: Change[] = [];
	const conflicts: Conflict[] = [];
	const skipped: string[] = [];
	const manual: string[] = [];

	if (plan.schema.ok) {
		changes.push(...plan.schema.value.changes);
		conflicts.push(...plan.schema.value.conflicts);
	} else {
		skipped.push(`Content model: ${plan.schema.error}`);
	}
	if (plan.taxonomies.ok) changes.push(...plan.taxonomies.value);
	else skipped.push(`Taxonomies: ${plan.taxonomies.error}`);
	for (const [plugin, settings] of plan.settings) {
		if (settings.ok) changes.push(...settings.value);
		else skipped.push(`${plugin} settings: ${settings.error}`);
	}
	if (!state.plugins.ok) skipped.push(`Plugin settings: ${state.plugins.error}`);

	// Supporter tiers that early access names but emdash-payments doesn't have.
	const releasesSettings = state.settings.get(RELEASES_PLUGIN_ID);
	const supporters = await readSupporterState(
		input.site,
		installedPlugins(state),
		kit,
		releasesSettings?.ok ? releasesSettings.value : undefined,
		{ checks: false },
	);
	const tiers = planTiers(supporters);
	changes.push(...tiers.changes);
	manual.push(...tiers.manual);
	if (supporters.tiers && !supporters.tiers.ok) {
		skipped.push(`Supporter tiers: ${supporters.tiers.error}`);
	} else if (supporters.wanted && !supporters.wanted.ok) {
		skipped.push(`Supporter tiers: ${supporters.wanted.error}`);
	}

	const index = navigationIndex(kit);
	if ("reason" in input.database) {
		manual.push(`Create the navigation index yourself (${input.database.reason}):\n${index.sql};`);
	} else {
		try {
			if (!(await input.database.hasIndex(index.name))) {
				changes.push({
					kind: "create-index",
					name: index.name,
					sql: index.sql,
					database: input.database.description,
				});
			}
		} catch (error) {
			skipped.push(`Navigation index: ${explain(error)}`);
			manual.push(`If the index is missing, create it yourself:\n${index.sql};`);
		}
	}

	return { url: input.site.url, user: state.user, changes, conflicts, skipped, manual };
}

async function applyChange(site: Site, database: Database | null, change: Change): Promise<void> {
	switch (change.kind) {
		case "create-collection": {
			const { slug, label, labelSingular } = change.collection;
			await site.createCollection({ slug, label, labelSingular });
			for (const field of change.collection.fields) await site.createField(slug, field);
			return;
		}
		case "add-field":
			return site.createField(change.collection, change.field);
		case "update-field":
			return site.updateField(change.collection, change.field, change.changes);
		case "create-taxonomy":
			return site.createTaxonomy(change.taxonomy);
		case "link-taxonomy":
			return site.updateTaxonomy(change.taxonomy, { collections: change.collections });
		case "setting":
			return site.updatePluginSettings(change.plugin, { [change.key]: change.to });
		case "create-index":
			if (!database) throw new Error("No database to create the index in.");
			return database.execute(change.sql);
		case "create-tier":
			return createTier(site, change);
	}
}

/**
 * Applies changes in order and stops at the first failure. Returns how many
 * were applied, and the failure if there was one.
 */
export async function applyMigrate(
	site: Site,
	database: Database | { reason: string },
	changes: readonly Change[],
	onApplied?: (change: Change, index: number) => void,
): Promise<{ applied: number; failed?: { change: Change; error: string } }> {
	const db = "reason" in database ? null : database;
	for (const [index, change] of changes.entries()) {
		try {
			await applyChange(site, db, change);
		} catch (error) {
			return { applied: index, failed: { change, error: explain(error) } };
		}
		onApplied?.(change, index);
	}
	return { applied: changes.length };
}
