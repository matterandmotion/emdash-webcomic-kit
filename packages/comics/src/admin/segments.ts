/**
 * Planning the slices of a tall strip. EmDash doesn't transform images taller
 * than 4000 px (V3), so long webtoon strips are stored as several pages of at
 * most 4000 px each, split into equal heights so no sliver is left over.
 */

export const MAX_SEGMENT_HEIGHT = 4000;

export interface Segment {
	y: number;
	height: number;
}

export function planSegments(height: number, max = MAX_SEGMENT_HEIGHT): Segment[] {
	if (!Number.isFinite(height) || height <= 0) return [];
	if (height <= max) return [{ y: 0, height }];
	const count = Math.ceil(height / max);
	const base = Math.floor(height / count);
	const segments: Segment[] = [];
	let y = 0;
	for (let index = 0; index < count; index++) {
		// The last segment takes the remainder of the integer division.
		const segmentHeight = index === count - 1 ? height - y : base;
		segments.push({ y, height: segmentHeight });
		y += segmentHeight;
	}
	return segments;
}

/** "strip.png", 2, 3 → "strip-2-of-3.png" */
export function segmentFilename(filename: string, index: number, total: number): string {
	const dot = filename.lastIndexOf(".");
	const base = dot > 0 ? filename.slice(0, dot) : filename;
	const extension = dot > 0 ? filename.slice(dot) : "";
	return `${base}-${index + 1}-of-${total}${extension}`;
}
