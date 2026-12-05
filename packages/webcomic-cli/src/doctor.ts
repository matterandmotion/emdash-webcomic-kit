import type { Connection } from "./connection.js";
import type { Database } from "./database.js";
import { type Change, type Conflict, describeChange } from "./plan.js";
import {
	callsReaderGuard,
	compareVersions,
	projectDependsOn,
	readAstroConfig,
	readMiddleware,
	readPurgeTargets,
	setsTrustedProxyHeaders,
	type WranglerConfig,
} from "./project.js";
import {
	isReleaseField,
	RELEASE_INSTALLMENT_FIELDS,
	RELEASE_SERIES_FIELDS,
	RELEASES_PLUGIN_ID,
} from "./releases.js";
import {
	DEFAULT_KIT,
	KIT_PLUGINS,
	type KitOptions,
	navigationIndex,
	PAYMENTS_PLUGIN_ID,
	READERS_PACKAGE,
} from "./requirements.js";
import { ADMIN_ROLE, isLocalUrl, type Site } from "./site.js";
import {
	activePlugins,
	explain,
	installedPlugins,
	planSite,
	readSiteState,
	type SiteState,
} from "./state.js";
import { missingTiers, readSupporterState, type SupporterState } from "./supporters.js";

/**
 * `doctor`: checks that a webcomic site is set up the way the kit expects. It
 * only reads; `migrate` fixes what it can.
 */

export type CheckStatus = "ok" | "warn" | "fail" | "skip";

export interface Check {
	id: string;
	title: string;
	status: CheckStatus;
	details: string[];
	/** What to do about a warning or failure. */
	fix?: string;
}

export interface DoctorInput {
	root: string | null;
	routes: readonly string[];
	wrangler: WranglerConfig | { unreadable: string } | null;
	emdashVersion: string | null;
	connection: Connection;
	site: Site;
	database: Database | { reason: string };
	kit?: KitOptions;
	/** doctor's own environment (for `EMDASH_TRUSTED_PROXY_HEADERS`). */
	env?: Record<string, string | undefined>;
}

export const MIN_EMDASH_VERSION = "1.6.0";

const MIGRATE_FIX = "Run `emdash-webcomic migrate`.";

function check(
	id: string,
	title: string,
	status: CheckStatus,
	details: string[] = [],
	fix?: string,
): Check {
	return { id, title, status, details, ...(fix ? { fix } : {}) };
}

function projectChecks(input: DoctorInput): Check[] {
	if (!input.root) {
		return [
			check(
				"project",
				"Project",
				"skip",
				["No astro.config found here or above, so config and route checks were skipped."],
				"Run this in your site's folder.",
			),
		];
	}
	const checks: Check[] = [];
	const version = input.emdashVersion;
	if (!version) {
		checks.push(
			check(
				"project",
				"Project",
				"fail",
				[`${input.root}: emdash isn't installed.`],
				"Run `npm install`.",
			),
		);
	} else if (compareVersions(version, MIN_EMDASH_VERSION) < 0) {
		checks.push(
			check(
				"project",
				"Project",
				"fail",
				[`EmDash ${version} is installed; the kit needs ${MIN_EMDASH_VERSION} or later.`],
				`Update emdash to ${MIN_EMDASH_VERSION} or later.`,
			),
		);
	} else {
		checks.push(check("project", "Project", "ok", [`${input.root}, EmDash ${version}`]));
	}
	const guard = readerGuardCheck(input.root);
	if (guard) checks.push(guard);
	const purge = purgeOrderCheck(input.root);
	if (purge) checks.push(purge);

	const wrangler = input.wrangler;
	if (wrangler && "unreadable" in wrangler) {
		checks.push(check("cloudflare", "Cloudflare config", "warn", [wrangler.unreadable]));
	} else if (wrangler) {
		const problems: string[] = [];
		const db = wrangler.d1.find((d1) => d1.binding === "DB");
		if (!db) problems.push("No D1 database is bound as DB.");
		else if (!db.database_id)
			problems.push(
				`The D1 database ${db.database_name ?? "DB"} has no database_id yet; fill it in before deploying.`,
			);
		if (!wrangler.r2.some((r2) => r2.binding === "MEDIA"))
			problems.push("No R2 bucket is bound as MEDIA, so uploads have nowhere to go.");
		if (wrangler.crons.length === 0)
			problems.push(
				"There's no cron trigger, so scheduled comics publish late and queued emails aren't sent.",
			);
		if (!wrangler.vars.EMDASH_SITE_URL)
			problems.push(
				"EMDASH_SITE_URL isn't in vars. EmDash needs the site's address when the site is built, or Cloudflare serves images without resizing; the webcomic template reads it from vars. Ignore this if you set EMDASH_SITE_URL when running `astro build`.",
			);
		checks.push(
			problems.length > 0
				? check("cloudflare", "Cloudflare config", "warn", problems, `Edit ${wrangler.path}.`)
				: check("cloudflare", "Cloudflare config", "ok", [wrangler.path]),
		);
	}
	return checks;
}

/**
 * With emdash-readers, the site's middleware must call `readerGuard()`:
 * Subscribers hold `media:read`, so without it any reader can list the whole
 * media library, images of comics that aren't out yet included.
 */
function readerGuardCheck(root: string): Check | null {
	if (!projectDependsOn(root, READERS_PACKAGE)) return null;
	const title = "Reader guard";
	const fix = `Call readerGuard() from "${READERS_PACKAGE}/middleware" in src/middleware.ts (export const onRequest = sequence(readerGuard(), …)).`;
	const middleware = readMiddleware(root);
	if (!middleware) {
		return check(
			"reader-guard",
			title,
			"fail",
			[
				"emdash-readers is installed but the site has no src/middleware.ts, so reader accounts can list every image in the media library, unreleased comics included.",
			],
			fix,
		);
	}
	if (!callsReaderGuard(middleware.source, READERS_PACKAGE)) {
		return check(
			"reader-guard",
			title,
			"fail",
			[
				`${middleware.path} doesn't call readerGuard(), so reader accounts can list every image in the media library, unreleased comics included, and open the admin.`,
			],
			fix,
		);
	}
	return check("reader-guard", title, "ok", [`${middleware.path} calls readerGuard()`]);
}

/**
 * emdash-readers' `purgeTargets` run in order when a reader deletes their
 * account, and deletion stops at the first that fails, with no rollback.
 * emdash-payments' purge cancels the reader's Stripe subscriptions, which
 * can't be undone, so it goes last: otherwise a later failure leaves the
 * account in place with its paid membership gone.
 */
function purgeOrderCheck(root: string): Check | null {
	if (!projectDependsOn(root, READERS_PACKAGE)) return null;
	const config = readAstroConfig(root);
	const targets = config ? readPurgeTargets(config.source) : null;
	if (!config || !targets?.includes(PAYMENTS_PLUGIN_ID)) return null;
	const title = "Account deletion";
	const after = targets.slice(targets.indexOf(PAYMENTS_PLUGIN_ID) + 1);
	if (after.length === 0) {
		return check("purge-order", title, "ok", [
			`purgeTargets: ${targets.join(", ")} (${PAYMENTS_PLUGIN_ID} last)`,
		]);
	}
	return check(
		"purge-order",
		title,
		"warn",
		[
			`${config.path} lists ${PAYMENTS_PLUGIN_ID} before ${after.join(", ")} in readers' purgeTargets. Deleting an account runs them in order and stops at the first that fails; payments cancels the reader's Stripe subscriptions, which can't be undone, so a later failure would leave the account with its membership gone.`,
		],
		`List ${PAYMENTS_PLUGIN_ID} last in purgeTargets.`,
	);
}

/**
 * emdash-readers limits sign-in emails per address and per client network.
 * On Cloudflare EmDash reads the client's address from Cloudflare's headers;
 * a Node server only knows it from a proxy header it's told to trust
 * (`EMDASH_TRUSTED_PROXY_HEADERS` or `trustedProxyHeaders`), and without one
 * only the per-address limit applies. doctor can't see the server's
 * environment, so it warns for a site that isn't local and doesn't answer
 * through Cloudflare, unless astro.config or doctor's own environment sets
 * the headers.
 */
async function clientAddressCheck(input: DoctorInput): Promise<Check | null> {
	if (!input.root || !projectDependsOn(input.root, READERS_PACKAGE)) return null;
	if (isLocalUrl(input.site.url)) return null;
	const title = "Sign-in limits";
	const config = readAstroConfig(input.root);
	if (config && setsTrustedProxyHeaders(config.source)) {
		return check("client-addresses", title, "ok", [
			`${config.path} sets trustedProxyHeaders, so readers' per-network sign-in limit sees client addresses.`,
		]);
	}
	const fromEnv = input.env?.EMDASH_TRUSTED_PROXY_HEADERS?.trim();
	if (fromEnv) {
		return check("client-addresses", title, "ok", [
			`EMDASH_TRUSTED_PROXY_HEADERS is ${fromEnv} here; the server needs the same.`,
		]);
	}
	let cloudflare: boolean;
	try {
		cloudflare = await input.site.servedByCloudflare();
	} catch (error) {
		return check("client-addresses", title, "skip", [explain(error)]);
	}
	if (cloudflare) {
		return check("client-addresses", title, "ok", [
			"The site answers through Cloudflare. On Workers, EmDash reads the client's address from Cloudflare's headers. A Node server behind Cloudflare's proxy needs EMDASH_TRUSTED_PROXY_HEADERS=cf-connecting-ip in its environment.",
		]);
	}
	return check(
		"client-addresses",
		title,
		"warn",
		[
			"The site doesn't answer through Cloudflare, so it runs on a server of its own (Node). There, readers' per-network limit on sign-in emails only works when EmDash trusts a header your proxy sets with the client's address; without one, only the per-address limit and the site-wide cap (the Readers setting signInEmailsPerHour) are left, and a script can use the cap up for everyone. doctor can't see the server's environment: if it already has EMDASH_TRUSTED_PROXY_HEADERS, run doctor with the same variable set.",
		],
		"Set EMDASH_TRUSTED_PROXY_HEADERS in the server's environment to the header your reverse proxy sets (such as x-forwarded-for or x-real-ip), and only behind a proxy that overwrites it.",
	);
}

function pluginCheck(state: SiteState): Check {
	if (!state.plugins.ok) return check("plugins", "Plugins", "skip", [state.plugins.error]);
	const active = activePlugins(state.plugins.value);
	const details: string[] = [];
	let status: CheckStatus = "ok";
	let fix: string | undefined;
	for (const plugin of KIT_PLUGINS) {
		if (active.has(plugin.id)) {
			details.push(`${plugin.id}: active`);
			continue;
		}
		const installed = state.plugins.value.some((p) => p.id === plugin.id);
		const what = installed ? "installed but not active" : "not installed";
		details.push(`${plugin.id}: ${what} (${plugin.purpose})`);
		if (plugin.need === "required") {
			status = "fail";
			fix = `Add ${plugin.package} to the plugins in astro.config.`;
		} else if (plugin.need === "recommended" && status === "ok") {
			status = "warn";
			fix = `Add ${plugin.package} to the plugins in astro.config.`;
		}
	}
	return check("plugins", "Plugins", status, details, fix);
}

function changesCheck(
	id: string,
	title: string,
	changes: { ok: true; value: Change[] } | { ok: false; error: string },
): Check {
	if (!changes.ok) return check(id, title, "skip", [changes.error]);
	if (changes.value.length === 0) return check(id, title, "ok");
	return check(id, title, "warn", changes.value.map(describeChange), MIGRATE_FIX);
}

function schemaCheck(
	id: string,
	title: string,
	changes: Change[],
	conflicts: readonly Conflict[],
): Check {
	const result = changesCheck(id, title, { ok: true, value: changes });
	if (conflicts.length > 0) {
		result.status = "fail";
		result.details.push(
			...conflicts.map(
				(conflict) => `${conflict.collection}.${conflict.field} ${conflict.reason}.`,
			),
		);
		result.fix =
			"Fix the conflicting fields by hand in the admin, then run `emdash-webcomic migrate`.";
	}
	return result;
}

/** Reader sign-in (emdash-readers): the provider is registered and the site can send email. */
function readerSignInCheck(supporters: SupporterState): Check | null {
	if (!supporters.readers) return null;
	const title = "Reader sign-in";
	const details: string[] = [];
	let status: CheckStatus = "ok";
	let fix: string | undefined;
	const provider = supporters.readerProvider;
	if (provider && !provider.ok) {
		details.push(`Couldn't read the sign-in providers: ${provider.error}`);
		status = "skip";
	} else if (provider?.ok && !provider.value) {
		details.push(
			"mm-readers is installed, but its sign-in provider isn't, so readers can't sign in.",
		);
		status = "fail";
		fix =
			"In astro.config, pass reader.authProvider to emdash({ authProviders }) and add reader.integration (see the emdash-readers README).";
	} else {
		details.push("The readers sign-in provider is registered.");
	}
	const email = supporters.emailAvailable;
	if (email && !email.ok) {
		details.push(`Couldn't check the site's email: ${email.error}`);
	} else if (email?.ok && !email.value) {
		details.push(
			"The site can't send email yet, so sign-in links can't go out. Set up email in the admin (Settings → Email, such as SMTP).",
		);
		if (status === "ok" || status === "skip") {
			status = "warn";
			fix = "Set up the site's email: Settings → Email in the admin.";
		}
	} else if (email?.ok) {
		details.push("The site can send email.");
	}
	return check("reader-sign-in", title, status, details, fix);
}

/**
 * Early access (emdash-releases with emdash-payments): the template reads
 * comics early through payments' tier check for signed-in readers, so all
 * three plugins are needed, and the tiers series name must exist.
 */
function earlyAccessCheck(supporters: SupporterState): Check | null {
	if (!supporters.releases && !supporters.payments) return null;
	const title = "Early access";
	const details: string[] = [];
	let status: CheckStatus = "ok";
	let fix: string | undefined;
	const warn = (detail: string, fixText: string) => {
		details.push(detail);
		if (status === "ok") {
			status = "warn";
			fix = fixText;
		}
	};
	if (supporters.releases && !supporters.payments) {
		warn(
			"emdash-releases is installed without emdash-payments, so nobody can read comics in early access: the template's /early pages ask payments whether a reader is a supporter.",
			"Add @matterandmotion/emdash-payments to the plugins in astro.config.",
		);
	}
	if (supporters.releases && !supporters.readers) {
		warn(
			"emdash-releases is installed without emdash-readers, so readers can't sign in to read early.",
			"Add @matterandmotion/emdash-readers to astro.config (see its README).",
		);
	}
	// migrate creates tiers only on a site that has none (supporters.ts, planTiers).
	const hasTiers = supporters.tiers?.ok === true && supporters.tiers.value.length > 0;
	for (const tier of missingTiers(supporters)) {
		warn(
			`${tier.wantedBy.join(", ")} ${tier.wantedBy.length === 1 ? "asks" : "ask"} for the tier "${tier.slug}", which emdash-payments doesn't have, so nobody can read those comics early.`,
			hasTiers
				? "Add the missing tiers in the admin (Payments → Tiers) and rank them against your other tiers: a reader's best tier opens everything ranked at or below it. migrate doesn't create them once the site has tiers."
				: MIGRATE_FIX,
		);
	}
	for (const part of [supporters.tiers, supporters.wanted, supporters.paymentProblems]) {
		if (part && !part.ok) details.push(`Couldn't check: ${part.error}`);
	}
	const problems = supporters.paymentProblems;
	if (problems?.ok) {
		for (const problem of problems.value) {
			warn(
				`emdash-payments: ${problem}`,
				"Set up emdash-payments in the admin: its keys, and each tier's Stripe price or Patreon tier (see its README).",
			);
		}
	}
	if (status === "ok") {
		if (supporters.tiers?.ok) {
			details.push(`Tiers: ${supporters.tiers.value.join(", ") || "(none)"}`);
		}
		if (supporters.wanted?.ok && supporters.wanted.value.size > 0) {
			details.push(
				`Early access asks for: ${[...supporters.wanted.value]
					.map(([tier, wantedBy]) => `${tier} (${wantedBy.join(", ")})`)
					.join("; ")}`,
			);
		}
	}
	return check("early-access", title, status, details, fix);
}

/**
 * Supporter early-access emails (`supporterEmails()` from emdash-notify, the
 * `mm-supporter-emails` task): it joins emdash-releases, emdash-payments and
 * emdash-notify, and the links in its emails must be absolute, so the site
 * needs its address. Without one, notify refuses to queue them
 * (`no-site-url`) and nobody is emailed.
 */
function supporterEmailsCheck(supporters: SupporterState): Check | null {
	if (!supporters.supporterEmails) return null;
	const title = "Supporter emails";
	const details: string[] = [];
	let status: CheckStatus = "ok";
	let fix: string | undefined;
	const missing = [
		supporters.releases ? null : "emdash-releases",
		supporters.payments ? null : "emdash-payments",
		supporters.notify ? null : "emdash-notify",
	].filter((name): name is string => name !== null);
	if (missing.length > 0) {
		details.push(
			`mm-supporter-emails is installed without ${missing.join(", ")}, so it can't email anyone: it reads early-access comics from emdash-releases and their supporters from emdash-payments, and sends through emdash-notify.`,
		);
		status = "warn";
		fix = `Add ${missing.map((name) => `@matterandmotion/${name}`).join(", ")} to the plugins in astro.config, or remove supporterEmails().`;
	}
	const origin = supporters.siteOrigin;
	if (origin && !origin.ok) {
		details.push(`Couldn't read the site's address: ${origin.error}`);
	} else if (origin?.ok && !origin.value) {
		details.push(
			"No site address is set (EMDASH_SITE_URL or the Site URL setting). Links in supporter emails then go to the address the site was set up at, if EmDash recorded one, and with none emdash-notify sends no supporter emails (no-site-url).",
		);
		if (status === "ok") {
			status = "warn";
			fix =
				"Set EMDASH_SITE_URL to the site's address (https://…): in wrangler.jsonc `vars` on Cloudflare, in the server's environment on Node. Or set the Site URL in Settings → General in the admin.";
		}
	} else if (origin?.ok) {
		details.push(`Links in supporter emails go to ${origin.value}.`);
	}
	return check("supporter-emails", title, status, details, fix);
}

async function seriesSlugCheck(
	site: Site,
	routes: readonly string[],
	kit: KitOptions,
): Promise<Check> {
	if (routes.length === 0) {
		return check("series-slugs", "Series addresses", "skip", [
			"No project folder to read routes from.",
		]);
	}
	const reserved = new Set(routes);
	const clashes: string[] = [];
	try {
		let cursor: string | undefined;
		do {
			const page = await site.list(kit.seriesCollection, cursor ? { cursor } : {});
			for (const item of page.items) {
				if (item.slug && reserved.has(item.slug.toLowerCase())) clashes.push(item.slug);
			}
			cursor = page.nextCursor;
		} while (cursor);
	} catch (error) {
		return check("series-slugs", "Series addresses", "skip", [explain(error)]);
	}
	if (clashes.length === 0) return check("series-slugs", "Series addresses", "ok");
	return check(
		"series-slugs",
		"Series addresses",
		"fail",
		clashes.map((slug) => `The series "${slug}" has the same address as the site's /${slug}.`),
		"Change those series' slugs.",
	);
}

async function indexCheck(input: DoctorInput, kit: KitOptions): Promise<Check> {
	const index = navigationIndex(kit);
	const title = "Navigation index";
	if ("reason" in input.database) {
		return check("navigation-index", title, "skip", [input.database.reason]);
	}
	try {
		if (await input.database.hasIndex(index.name)) {
			return check("navigation-index", title, "ok", [
				`${index.name} in the ${input.database.description}`,
				// SQLite won't drop a column an index uses (docs/emdash-upgrades.md §2).
				`While it exists, deleting the ${kit.collection} series or number field fails (SQLite won't drop an indexed column). To delete one, run DROP INDEX ${index.name}; first.`,
			]);
		}
		return check(
			"navigation-index",
			title,
			"warn",
			[
				`${index.name} is missing from the ${input.database.description}. Next and previous links get slower as a series grows.`,
			],
			MIGRATE_FIX,
		);
	} catch (error) {
		return check("navigation-index", title, "skip", [explain(error)]);
	}
}

export async function runDoctor(input: DoctorInput): Promise<Check[]> {
	const kit = input.kit ?? DEFAULT_KIT;
	const checks = projectChecks(input);

	let state: SiteState;
	try {
		state = await readSiteState(input.site, input.routes, kit);
	} catch (error) {
		checks.push(
			check(
				"connection",
				"Site",
				"fail",
				[`${input.site.url}: ${explain(error)}`, ...input.connection.notes],
				"Check --url and how you sign in (--token, EMDASH_TOKEN or `npx emdash login`).",
			),
		);
		checks.push(await indexCheck(input, kit));
		return checks;
	}

	const who = state.user.name ?? state.user.email;
	const connection = check("connection", "Site", "ok", [
		`${input.site.url}, signed in as ${who} (${input.connection.source})`,
		...input.connection.notes,
	]);
	if (state.user.role < ADMIN_ROLE) {
		connection.status = "warn";
		connection.details.push("Some checks need an administrator.");
	}
	checks.push(connection);
	checks.push(pluginCheck(state));

	const plan = planSite(state, input.routes, kit);
	if (!plan.schema.ok) {
		checks.push(check("schema", "Content model", "skip", [plan.schema.error]));
		if (plan.releases) {
			checks.push(check("release-fields", "Release fields", "skip", [plan.schema.error]));
		}
	} else {
		// The release profile's fields get a check of their own, so a site that
		// adds emdash-releases sees what it needs.
		const { changes, conflicts } = plan.schema.value;
		const isRelease = (collection: string, field: string) =>
			plan.releases && isReleaseField(kit, collection, field);
		const releaseChange = (change: Change) =>
			(change.kind === "add-field" && isRelease(change.collection, change.field.slug)) ||
			(change.kind === "update-field" && isRelease(change.collection, change.field));
		const releaseConflict = (conflict: Conflict) => isRelease(conflict.collection, conflict.field);
		checks.push(
			schemaCheck(
				"schema",
				"Content model",
				changes.filter((change) => !releaseChange(change)),
				conflicts.filter((conflict) => !releaseConflict(conflict)),
			),
		);
		if (plan.releases) {
			const result = schemaCheck(
				"release-fields",
				"Release fields",
				changes.filter(releaseChange),
				conflicts.filter(releaseConflict),
			);
			if (result.status === "ok") {
				const names = (fields: ReadonlyArray<{ slug: string }>) =>
					fields.map((field) => field.slug).join(", ");
				result.details.push(
					`${kit.collection}: ${names(RELEASE_INSTALLMENT_FIELDS)}`,
					`${kit.seriesCollection}: ${names(RELEASE_SERIES_FIELDS)}`,
				);
			}
			checks.push(result);
		}
	}
	checks.push(changesCheck("taxonomies", "Taxonomies", plan.taxonomies));

	const settingChanges: Change[] = [];
	const settingErrors: string[] = [];
	for (const [plugin, changes] of plan.settings) {
		if (changes.ok) settingChanges.push(...changes.value);
		else settingErrors.push(`${plugin}: ${changes.error}`);
	}
	if (plan.settings.size === 0) {
		checks.push(
			check("settings", "Plugin settings", "skip", ["No kit plugins with settings are installed."]),
		);
	} else if (settingErrors.length > 0 && settingChanges.length === 0) {
		checks.push(check("settings", "Plugin settings", "skip", settingErrors));
	} else {
		const result = changesCheck("settings", "Plugin settings", { ok: true, value: settingChanges });
		result.details.push(...settingErrors);
		checks.push(result);
	}

	const releasesSettings = state.settings.get(RELEASES_PLUGIN_ID);
	const supporters = await readSupporterState(
		input.site,
		installedPlugins(state),
		kit,
		releasesSettings?.ok ? releasesSettings.value : undefined,
	);
	for (const result of [
		readerSignInCheck(supporters),
		await clientAddressCheck(input),
		earlyAccessCheck(supporters),
		supporterEmailsCheck(supporters),
	]) {
		if (result) checks.push(result);
	}

	checks.push(await seriesSlugCheck(input.site, plan.reserved, kit));
	checks.push(await indexCheck(input, kit));
	return checks;
}
