/**
 * A stand-in for Tapas, serving a made-up series through `fetch`. The pages
 * and JSON copy the structure of tapas.io's own (class names, data
 * attributes, the page script's settings, the JSON envelopes), not its
 * content.
 */

export interface FakeComment {
	id: number;
	author: string;
	date: string;
	body: string;
	replies?: FakeComment[];
}

export interface FakeEpisode {
	id: number;
	scene: number;
	title: string;
	/** ISO 8601. */
	date: string;
	panels: number;
	note?: string;
	tags?: string[];
	free?: boolean;
	nsfw?: boolean;
	comments?: FakeComment[];
}

export interface FakeSeries {
	id: number;
	name: string;
	title: string;
	description: string;
	comic?: boolean;
	episodes: FakeEpisode[];
}

const escapeHtml = (text: string) =>
	text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");

function pageScript(series: FakeSeries, episode: FakeEpisode, pageType: string): string {
	return `<script type="text/javascript">
    pandaWeb.episode({
        openAd: false,
        comment: {},
        comic: ${series.comic !== false},
        seriesId: ${series.id},
        seriesType: 'COMMUNITY',
        episode: {
            id: ${episode.id},
            free: ${episode.free !== false},
            unlocked: false,
            title: ${JSON.stringify(episode.title)},
            scene: ${episode.scene},
            nsfw: ${episode.nsfw === true},
        },
        url: '${series.name}',
        pageType: '${pageType}',
        isFirstEpisode: ${episode.scene === 1},
        seriesTitle: ${JSON.stringify(series.title)}
    });
    pandaWeb.common();
</script>`;
}

function episodeViewer(series: FakeSeries, episode: FakeEpisode): string {
	const index = series.episodes.indexOf(episode);
	const next = series.episodes[index + 1]?.id ?? -1;
	const prev = series.episodes[index - 1]?.id ?? -1;
	const panels = Array.from(
		{ length: episode.panels },
		(_, n) => `<img class="content__img js-lazy"
                                 src="data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw=="
                                 data-src="https://us-a.tapas.io/c/${episode.id}/panel-${n + 1}.png?__token__=exp=1800000000~acl=/c/*~hmac=abc123"
                                 data-height="50"
                                 data-width="40"
                                 width="40" height="50" draggable="false">`,
	).join("\n");
	return `<div class="js-episode-viewer">
    <div id="episode-${episode.id}"
         class="episode-unit js-episode-wrap"
         data-ep-id="${episode.id}"
         data-ep-title="${escapeHtml(episode.title)}"
         data-ep-is-mature="${episode.nsfw === true}"
         data-prev-id="${prev}"
         data-is-rental="${episode.free === false}"
         data-next-id="${next}">
        <div class="viewer">
            <div class="viewer__header">
                <p class="title">${escapeHtml(episode.title)}</p>
                <p class="date">${episode.date.slice(0, 10)}</p>
            </div>
            <article class="viewer__body js-episode-article main__body">
${episode.free === false || episode.nsfw ? "" : panels}
            </article>
        </div>
        <div class="viewer-bottom">
            <div class="viewer-section viewer-section--episode">
                <div class="grid-section__right">
                    <div class="name-wrapper"><a class="name truncated" href="/creator">Creator</a><p class="author-label">Creator</p></div>
                    <p class="text js-episode-story text--nm">${escapeHtml(episode.note ?? "").replaceAll("\n", "<br>")}</p>
                    <div class="tags">${(episode.tags ?? []).map((tag) => `#${escapeHtml(tag)}`).join(" ")}</div>
                </div>
            </div>
        </div>
    </div>
</div>`;
}

export function seriesPage(series: FakeSeries): string {
	const first = series.episodes[0] as FakeEpisode;
	return `<!DOCTYPE html><html><head><title>Read ${escapeHtml(series.title)} | Tapas Web Community</title></head><body>
${episodeViewer(series, first)}
<div class="info-body">
    <div class="info-body__top">
        <div class="thumb-wrapper thumb-wrapper--mg15">
            <a class="thumb js-series-btn">
                <img src="https://us-a.tapas.io/sa/${series.id}/cover.png" alt="${escapeHtml(series.title)}">
                <div class="thumb-overlay"></div>
            </a>
        </div>
        <div class="title-wrapper title-wrapper--mg6">
            <a class="title js-series-btn">${escapeHtml(series.title)}</a>
            <p class="stat"><span>1k views</span></p>
        </div>
    </div>
    <div class="info-body__center clamp clamp--on js-series-description js-series-btn">${escapeHtml(series.description)}</div>
</div>
<div class="episode-list"><p class="list-header__left js-ep-cnt">${series.episodes.length} episodes</p></div>
${pageScript(series, first, "series")}
</body></html>`;
}

export function episodePage(series: FakeSeries, episode: FakeEpisode): string {
	return `<!DOCTYPE html><html><head><title>${escapeHtml(episode.title)}</title></head><body>
${episodeViewer(series, episode)}
${pageScript(series, episode, "episode")}
</body></html>`;
}

function commentHtml(comment: FakeComment, reply: boolean): string {
	const body = `<div class="body__writer"><a class="writer__name" href="/u${comment.id}">${escapeHtml(comment.author)}</a><p class="writer__date">${comment.date}</p></div>
                    <div class="body__comment js-comment-body">${escapeHtml(comment.body)}</div>`;
	if (reply) {
		return `<div class="reply-wrapper js-comment-reply" id="comment-row-${comment.id}">
            <div class="body__reply">
                <div class="reply__body" id="comment-box-${comment.id}">
                    ${body}
                </div>
            </div>
        </div>`;
	}
	const replies = comment.replies?.length ?? 0;
	return `<div class="comment-row-wrap js-comment-parent-row" id="comment-row-${comment.id}">
            <div class="comment-row">
                <div class="row__body">
                    <div class="body__row" id="comment-box-${comment.id}">
                        ${body}
                        <div>
                            <a class="body__button js-toggle-reply-btn${replies ? "" : " hidden"}"
                               data-reply-cnt="${replies}" data-id="${comment.id}">
                                <span class="button__label js-toggle-reply-label">View ${replies} replies</span></a>
                        </div>
                    </div>
                </div>
            </div>
            <div class="comment-row__reply hidden js-reply-list"></div>
        </div>`;
}

const pagination = (page: number, hasNext: boolean, limit: number) => ({
	since: 1_796_220_000_000,
	page: hasNext ? page + 1 : page,
	has_next: hasNext,
	sort: "OLDEST",
	max_limit: limit,
});

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json;charset=UTF-8", ...headers },
	});

export interface FakeTapasOptions {
	image: Uint8Array<ArrayBuffer>;
	/** Episodes per page of the list (Tapas uses 20). */
	listPageSize?: number;
	/** Comments per page (Tapas uses 10). */
	commentPageSize?: number;
	/** Answer this many requests with 429 before serving normally. */
	refuse?: number;
	/** Retry-After on those 429s, in seconds. */
	retryAfter?: number;
}

export function createFakeTapas(series: FakeSeries[], options: FakeTapasOptions) {
	const requests: string[] = [];
	let refusals = options.refuse ?? 0;
	const listSize = options.listPageSize ?? 20;
	const commentSize = options.commentPageSize ?? 10;
	const byName = new Map(series.map((s) => [s.name, s]));
	const byId = new Map(series.map((s) => [s.id, s]));
	const episodes = new Map(
		series.flatMap((s) =>
			s.episodes.map((episode) => [episode.id, { series: s, episode }] as const),
		),
	);

	const fakeFetch = (async (input: string | URL | Request) => {
		const url = new URL(String(input instanceof Request ? input.url : input));
		requests.push(`${url.hostname}${url.pathname}${url.search}`);
		if (refusals > 0 && url.hostname === "tapas.io") {
			refusals--;
			return new Response("slow down", {
				status: 429,
				headers: options.retryAfter ? { "Retry-After": String(options.retryAfter) } : {},
			});
		}
		if (url.hostname === "us-a.tapas.io") {
			return new Response(options.image, { headers: { "Content-Type": "image/png" } });
		}
		if (url.hostname !== "tapas.io") return new Response("not here", { status: 404 });

		let match = /^\/series\/(\d+)\/episodes$/.exec(url.pathname);
		if (match) {
			const s = byId.get(Number(match[1]));
			if (!s) return json({ code: 404, msg: "Not found" }, 404);
			const page = Number(url.searchParams.get("page") ?? 1);
			const slice = s.episodes.slice((page - 1) * listSize, page * listSize);
			return json({
				code: 200,
				msg: "",
				data: {
					pagination: pagination(page, page * listSize < s.episodes.length, listSize),
					body: "<li>…</li>",
					episodes: slice.map((episode) => ({
						id: episode.id,
						title: episode.title,
						thumb_url: `https://us-a.tapas.io/sa/${episode.id}/thumb.png`,
						publish_date: episode.date.replace(".000Z", "Z"),
						scene: episode.scene,
						free: episode.free !== false,
						nsfw: episode.nsfw === true,
						mature: false,
						must_pay: episode.free === false,
						early_access: false,
						scheduled: false,
						comment_cnt: (episode.comments ?? []).reduce(
							(sum, comment) => sum + 1 + (comment.replies?.length ?? 0),
							0,
						),
					})),
				},
			});
		}
		match = /^\/series\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
		if (match) {
			const s = byName.get(match[1] ?? "");
			return s
				? new Response(seriesPage(s), { headers: { "Content-Type": "text/html" } })
				: new Response("Not found", { status: 404 });
		}
		match = /^\/episode\/(\d+)$/.exec(url.pathname);
		if (match) {
			const found = episodes.get(Number(match[1]));
			return found
				? new Response(episodePage(found.series, found.episode), {
						headers: { "Content-Type": "text/html" },
					})
				: new Response("Not found", { status: 404 });
		}
		match = /^\/comment\/(\d+)\/(\d+)\/replies$/.exec(url.pathname);
		if (match) {
			const comment = episodes
				.get(Number(match[1]))
				?.episode.comments?.find((c) => c.id === Number(match?.[2]));
			return json({
				code: 200,
				msg: "",
				data: {
					pagination: pagination(1, false, 20),
					html: (comment?.replies ?? []).map((reply) => commentHtml(reply, true)).join("\n"),
				},
			});
		}
		match = /^\/comment\/(\d+)$/.exec(url.pathname);
		if (match) {
			const all = episodes.get(Number(match[1]))?.episode.comments ?? [];
			const page = Number(url.searchParams.get("page") ?? 1);
			const slice = all.slice((page - 1) * commentSize, page * commentSize);
			return json({
				code: 200,
				msg: "",
				data: {
					pagination: pagination(page, page * commentSize < all.length, commentSize),
					total_comment_cnt: all.length,
					html: slice.map((comment) => commentHtml(comment, false)).join("\n"),
				},
			});
		}
		return new Response("Not found", { status: 404 });
	}) as typeof fetch;

	return { fetch: fakeFetch, requests };
}

/** A made-up series: two free episodes, one locked, one mature. */
export function lanternMoths(): FakeSeries {
	return {
		id: 4242,
		name: "Lantern-Moths",
		title: "Lantern Moths",
		description: "Two moths keep a lighthouse.\n\nUpdates on Fridays.",
		episodes: [
			{
				id: 9001,
				scene: 1,
				title: "First Light",
				date: "2024-03-01T15:30:00.000Z",
				panels: 2,
				note: "Welcome aboard!\nThanks for reading.",
				tags: ["moths", "night_shift"],
				comments: [
					{
						id: 501,
						author: "Reader One",
						date: "Mar 02, 2024",
						body: "Lovely colours & mood",
						replies: [{ id: 601, author: "Creator", date: "Mar 03, 2024", body: "Thank you!" }],
					},
					{ id: 502, author: "Reader Two", date: "Mar 05, 2024", body: "More please" },
					{ id: 503, author: "Reader Three", date: "2 hours ago", body: "Rereading this" },
				],
			},
			{
				id: 9002,
				scene: 2,
				title: "Second Light",
				date: "2024-03-08T15:30:00.000Z",
				panels: 1,
				tags: ["moths"],
			},
			{
				id: 9003,
				scene: 3,
				title: "Paid Light",
				date: "2024-03-15T15:30:00.000Z",
				panels: 1,
				free: false,
			},
			{
				id: 9004,
				scene: 4,
				title: "Night Light",
				date: "2024-03-22T15:30:00.000Z",
				panels: 1,
				nsfw: true,
			},
		],
	};
}
