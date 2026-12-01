import { MAX_SEGMENT_HEIGHT, planSegments, segmentFilename } from "./segments.js";

/**
 * Splits an image taller than `max` pixels into equal segments in the browser,
 * before upload. GIFs (which may be animated) and SVGs are left whole.
 */
export async function splitTallImage(file: File, max = MAX_SEGMENT_HEIGHT): Promise<File[]> {
	if (
		!file.type.startsWith("image/") ||
		file.type === "image/gif" ||
		file.type === "image/svg+xml"
	) {
		return [file];
	}
	const bitmap = await createImageBitmap(file);
	try {
		const segments = planSegments(bitmap.height, max);
		if (segments.length <= 1) return [file];
		const type = file.type === "image/jpeg" || file.type === "image/webp" ? file.type : "image/png";
		const parts: File[] = [];
		for (const [index, segment] of segments.entries()) {
			const canvas = document.createElement("canvas");
			canvas.width = bitmap.width;
			canvas.height = segment.height;
			const context = canvas.getContext("2d");
			if (!context) throw new Error("This browser can't slice images (no canvas).");
			context.drawImage(
				bitmap,
				0,
				segment.y,
				bitmap.width,
				segment.height,
				0,
				0,
				bitmap.width,
				segment.height,
			);
			const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.92));
			if (!blob) throw new Error(`Couldn't slice ${file.name}.`);
			parts.push(new File([blob], segmentFilename(file.name, index, segments.length), { type }));
		}
		return parts;
	} finally {
		bitmap.close();
	}
}
