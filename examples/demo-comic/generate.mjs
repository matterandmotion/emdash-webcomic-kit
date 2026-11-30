#!/usr/bin/env node
// Generates the demo comic's page images (simple drawn panels with captions).
// The output is dedicated to the public domain (CC0) and committed next to the
// template's seed, so tests and the demo site never need outside artwork.
//
//   node examples/demo-comic/generate.mjs
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

const outDir = new URL("../../templates/webcomic/seed/media/", import.meta.url).pathname;

const series = {
	"the-lighthouse": {
		title: "The Lighthouse",
		ink: "#1d3557",
		paper: "#f1faee",
		accent: "#e63946",
	},
	"night-shift": { title: "Night Shift", ink: "#2b2d42", paper: "#edf2f4", accent: "#8d99ae" },
};

/** Each comic: series, number, title, and one caption per page (or per webtoon segment). */
export const comics = [
	{
		series: "the-lighthouse",
		number: 1,
		title: "A Light on the Hill",
		pages: [["A light on the hill.", "Nobody has lived there for years.", "Until tonight."]],
	},
	{
		series: "the-lighthouse",
		number: 2,
		title: "The Keeper",
		pages: [
			["A knock at the door.", '"Who\'s there?"', "Silence."],
			["The door opens on its own.", "Footprints in the dust.", "Fresh ones."],
		],
	},
	{
		series: "the-lighthouse",
		number: 3,
		title: "Fog",
		pages: [["The fog rolls in.", "The lamp still turns.", "Someone is winding it."]],
	},
	{
		series: "the-lighthouse",
		number: 4,
		title: "First Wave",
		pages: [["The storm arrives.", "The first wave hits the rocks.", "The light goes out."]],
	},
	{
		series: "the-lighthouse",
		number: 5,
		title: "Down the Stairs",
		vertical: true,
		pages: [
			["Down the spiral stairs.", "One step at a time.", "The sound of water."],
			["The cellar is flooded.", "Something glints below.", "To be continued."],
		],
	},
	{
		series: "night-shift",
		number: 1,
		title: "Clock In",
		pages: [["11:58 p.m.", "The night manager waves.", '"Same as always?"']],
	},
	{
		series: "night-shift",
		number: 2,
		title: "Coffee",
		pages: [["3 a.m. coffee.", "It tastes like Tuesday.", "It is Thursday."]],
	},
];

function escapeXml(text) {
	return text.replace(
		/[<>&"']/g,
		(c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c],
	);
}

function pageSvg({ seriesSlug, number, title, captions, pageIndex, vertical }) {
	const s = series[seriesSlug];
	const width = 800;
	const height = vertical ? 1600 : 1120;
	const header = 90;
	const gap = 24;
	const panelHeight = (height - header - gap * (captions.length + 1)) / captions.length;
	const panels = captions
		.map((caption, i) => {
			const y = header + gap + i * (panelHeight + gap);
			const cx = 400 + (i % 2 === 0 ? -120 : 120);
			const cy = y + panelHeight / 2 + 20;
			return `
	<rect x="40" y="${y}" width="720" height="${panelHeight}" rx="10" fill="${s.paper}" stroke="${s.ink}" stroke-width="6"/>
	<circle cx="${cx}" cy="${cy}" r="${Math.min(90, panelHeight / 4)}" fill="${i === captions.length - 1 ? s.accent : s.ink}" opacity="0.85"/>
	<rect x="60" y="${y + 18}" width="${Math.min(680, caption.length * 17 + 40)}" height="56" rx="6" fill="#ffffff" stroke="${s.ink}" stroke-width="3"/>
	<text x="80" y="${y + 55}" font-family="sans-serif" font-size="28" fill="${s.ink}">${escapeXml(caption)}</text>`;
		})
		.join("");
	const label = `${s.title} · #${number} ${title}${pageIndex > 0 ? ` · ${vertical ? "part" : "page"} ${pageIndex + 1}` : ""}`;
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
	<rect width="100%" height="100%" fill="${s.ink}"/>
	<text x="40" y="58" font-family="sans-serif" font-size="30" font-weight="bold" fill="${s.paper}">${escapeXml(label)}</text>${panels}
</svg>`;
}

export function fileName(comic, pageIndex) {
	return `${comic.series}-${String(comic.number).padStart(3, "0")}-${pageIndex + 1}.png`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
	await mkdir(outDir, { recursive: true });
	for (const comic of comics) {
		for (const [pageIndex, captions] of comic.pages.entries()) {
			const svg = pageSvg({
				seriesSlug: comic.series,
				number: comic.number,
				title: comic.title,
				captions,
				pageIndex,
				vertical: comic.vertical,
			});
			const file = join(outDir, fileName(comic, pageIndex));
			await sharp(Buffer.from(svg)).png({ palette: true, compressionLevel: 9 }).toFile(file);
			console.log(file);
		}
	}
}
