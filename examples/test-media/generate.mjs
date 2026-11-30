#!/usr/bin/env node
// Generates test fixtures for image handling (CC0):
//   animated.gif     3-frame animated comic panel (800x600), to check animation survives transforms
//   tall-strip.png   800x6000 vertical strip, taller than Cloudflare's 4000 px transform limit
//
//   node examples/test-media/generate.mjs
import { join } from "node:path";
import sharp from "sharp";

const dir = new URL(".", import.meta.url).pathname;

function frame(label, fill) {
	return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600">
	<rect width="100%" height="100%" fill="#f1faee"/>
	<rect x="30" y="30" width="740" height="540" rx="12" fill="none" stroke="#1d3557" stroke-width="8"/>
	<circle cx="400" cy="300" r="140" fill="${fill}"/>
	<text x="60" y="90" font-family="sans-serif" font-size="40" fill="#1d3557">${label}</text>
</svg>`);
}

const frames = await Promise.all(
	[
		["Frame 1", "#1d3557"],
		["Frame 2", "#457b9d"],
		["Frame 3", "#e63946"],
	].map(([label, fill]) => sharp(frame(label, fill)).png().toBuffer()),
);
await sharp(frames, { join: { animated: true } })
	.gif({ delay: [400, 400, 400], loop: 0, colours: 32 })
	.toFile(join(dir, "animated.gif"));

const bands = Array.from({ length: 12 }, (_, i) => {
	const y = i * 500;
	return `<rect x="0" y="${y}" width="800" height="500" fill="${i % 2 ? "#a8dadc" : "#f1faee"}"/>
	<text x="40" y="${y + 80}" font-family="sans-serif" font-size="48" fill="#1d3557">Segment ${i + 1} of 12 (y=${y})</text>`;
}).join("\n");
await sharp(
	Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="6000">${bands}</svg>`),
)
	.png({ palette: true, compressionLevel: 9 })
	.toFile(join(dir, "tall-strip.png"));

console.log("wrote animated.gif and tall-strip.png");
