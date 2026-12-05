import type { Change } from "./plan.js";
import { RELEASES_PLUGIN_ID } from "./releases.js";
import {
	type KitOptions,
	NOTIFY_PLUGIN_ID,
	PAYMENTS_PLUGIN_ID,
	READERS_PLUGIN_ID,
	SUPPORTER_EMAILS_PLUGIN_ID,
} from "./requirements.js";
import type { PluginSettings, Site } from "./site.js";
import { explain, type Part } from "./state.js";

/**
 * Early access and reader accounts: what `doctor` checks and `migrate` sets up
 * when a site installs emdash-releases, emdash-payments, emdash-readers or the
 * supporter-email task. It reads only what the plugins and EmDash show an
 * administrator (tier names, setup problems, which sign-in providers exist,
 * whether email works, the site's address), never a secret setting.
 */

export interface SupporterState {
	releases: boolean;
	payments: boolean;
	readers: boolean;
	/** The tier slugs emdash-payments has; null without it. */
	tiers: Part<string[]> | null;
	/** Tiers that early access asks for, each with who asks; null without emdash-releases. */
	wanted: Part<Map<string, string[]>> | null;
	/** Setup problems emdash-payments reports in its overview; null without it. */
	paymentProblems: Part<string[]> | null;
	/** Whether the emdash-readers sign-in provider is registered; null without it. */
	readerProvider: Part<boolean> | null;
	/** Whether the site can send email (sign-in links need it); null without emdash-readers. */
	emailAvailable: Part<boolean> | null;
	/** Whether the supporter early-access email task (`mm-supporter-emails`) is installed. */
	supporterEmails: boolean;
	notify: boolean;
	/**
	 * The site's chosen address (null when none is set), which links in
	 * supporter emails need; null without the supporter-email task.
	 */
	siteOrigin: Part<string | null> | null;
}

async function part<T>(read: () => Promise<T>): Promise<Part<T>> {
	try {
		return { ok: true, value: await read() };
	} catch (error) {
		return { ok: false, error: explain(error) };
	}
}

/** The emdash-readers sign-in provider's ID (`/_emdash/api/auth/readers/*`). */
export const READERS_PROVIDER_ID = "readers";

/**
 * Tiers that early access asks for: each series with early-access days and a
 * tier, and emdash-releases' default tier.
 */
async function wantedTiers(
	site: Site,
	kit: KitOptions,
	releasesSettings: PluginSettings | undefined,
): Promise<Map<string, string[]>> {
	const wanted = new Map<string, string[]>();
	const want = (tier: unknown, who: string) => {
		if (typeof tier !== "string" || !tier.trim()) return;
		const slug = tier.trim().toLowerCase();
		wanted.set(slug, [...(wanted.get(slug) ?? []), who]);
	};
	let cursor: string | undefined;
	do {
		const page = await site.list(kit.seriesCollection, cursor ? { cursor } : {});
		for (const item of page.items) {
			const days = Number(item.data?.early_access_days ?? 0);
			if (days > 0) want(item.data?.early_access_tier, `series "${item.slug}"`);
		}
		cursor = page.nextCursor;
	} while (cursor);
	want(releasesSettings?.values.defaultTier, `${RELEASES_PLUGIN_ID} defaultTier`);
	return wanted;
}

/**
 * Reads the state. `checks: false` reads only what `migrate` plans from (the
 * tiers), not what `doctor` reports (setup problems, sign-in, email).
 */
export async function readSupporterState(
	site: Site,
	installed: ReadonlySet<string>,
	kit: KitOptions,
	releasesSettings?: PluginSettings,
	{ checks = true }: { checks?: boolean } = {},
): Promise<SupporterState> {
	const releases = installed.has(RELEASES_PLUGIN_ID);
	const payments = installed.has(PAYMENTS_PLUGIN_ID);
	const readers = installed.has(READERS_PLUGIN_ID);
	const supporterEmails = installed.has(SUPPORTER_EMAILS_PLUGIN_ID);
	return {
		releases,
		payments,
		readers,
		tiers: payments
			? await part(async () => {
					const list = await site.pluginRoute<{ tiers?: Array<{ slug?: unknown }> }>(
						PAYMENTS_PLUGIN_ID,
						"tiers/list",
					);
					return (list.tiers ?? [])
						.map((tier) => tier.slug)
						.filter((slug): slug is string => typeof slug === "string");
				})
			: null,
		wanted: releases ? await part(() => wantedTiers(site, kit, releasesSettings)) : null,
		paymentProblems:
			payments && checks
				? await part(async () => {
						const overview = await site.pluginRoute<{ problems?: unknown }>(
							PAYMENTS_PLUGIN_ID,
							"overview",
						);
						return Array.isArray(overview.problems)
							? overview.problems.filter((item): item is string => typeof item === "string")
							: [];
					})
				: null,
		readerProvider:
			readers && checks
				? await part(async () => (await site.authProviders()).includes(READERS_PROVIDER_ID))
				: null,
		emailAvailable: readers && checks ? await part(() => site.emailAvailable()) : null,
		supporterEmails,
		notify: installed.has(NOTIFY_PLUGIN_ID),
		siteOrigin: supporterEmails && checks ? await part(() => site.siteOrigin()) : null,
	};
}

/** "supporter" → "Supporter", "gold-tier" → "Gold tier". */
function tierName(slug: string): string {
	const words = slug.replace(/[-_]+/g, " ");
	return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A tier that early access names but emdash-payments doesn't have, and who names it. */
export interface MissingTier {
	slug: string;
	wantedBy: string[];
}

/** Tiers that early access names but emdash-payments doesn't have, by slug. */
export function missingTiers(state: SupporterState): MissingTier[] {
	if (!state.tiers?.ok || !state.wanted?.ok) return [];
	const have = new Set(state.tiers.value);
	return [...state.wanted.value]
		.filter(([slug]) => !have.has(slug))
		.map(([slug, wantedBy]) => ({ slug, wantedBy }))
		.sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
}

/**
 * What `migrate` does about missing tiers. A tier's rank decides who reads
 * what (a reader's best tier opens everything ranked at or below it), so
 * `migrate` only creates tiers on a site that has none yet: there, early
 * access then works without renaming anything, and nobody can get a tier
 * until the creator adds its Stripe price or Patreon tier. They're ranked 1,
 * 2, … in alphabetical order, for the creator to check. When the site has
 * tiers already, a new one at any rank would open its comics to some
 * existing supporters or shut others out, so it's left for the creator to
 * add and rank (`manual`), and `doctor` keeps reporting it.
 */
export function planTiers(state: SupporterState): { changes: Change[]; manual: string[] } {
	const missing = missingTiers(state);
	if (missing.length === 0) return { changes: [], manual: [] };
	const existing = state.tiers?.ok ? state.tiers.value : [];
	if (existing.length > 0) {
		return {
			changes: [],
			manual: missing.map(
				(tier) =>
					`Add the supporter tier "${tier.slug}" in the admin (Payments → Tiers), named by ${tier.wantedBy.join(", ")}, and rank it against your other tiers (${existing.join(", ")}): a reader's best tier opens everything ranked at or below it. migrate doesn't create it, because any rank it picked could open those comics to supporters who shouldn't read them.`,
			),
		};
	}
	return {
		changes: missing.map((tier, index) => ({
			kind: "create-tier",
			slug: tier.slug,
			name: tierName(tier.slug),
			rank: index + 1,
			wantedBy: tier.wantedBy,
		})),
		manual: [],
	};
}

/** Creates a tier through emdash-payments' `tiers/save` route. */
export async function createTier(
	site: Site,
	change: Extract<Change, { kind: "create-tier" }>,
): Promise<void> {
	const result = await site.pluginRoute<{ ok?: boolean; error?: string }>(
		PAYMENTS_PLUGIN_ID,
		"tiers/save",
		{ slug: change.slug, name: change.name, rank: change.rank },
	);
	if (result.ok !== true) throw new Error(`tiers/save: ${result.error ?? "refused"}`);
}
