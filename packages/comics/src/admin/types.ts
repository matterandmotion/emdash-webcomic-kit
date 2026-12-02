/** Props EmDash passes to a plugin field widget (`fields` export of the admin entry). */
export interface FieldWidgetProps {
	value: unknown;
	onChange: (value: unknown) => void;
	label: string;
	id: string;
	required?: boolean;
	options?: Record<string, unknown> | Array<{ value: string; label: string }>;
	validation?: Record<string, unknown>;
	minimal?: boolean;
}

/** One comic page, as stored in the `pages` repeater. */
export interface PageItem {
	image: ImageValue | null;
	alt: string;
	transcript: string;
	hovertext: string;
	/** Fingerprint of the file the page came from (see fingerprint.ts). */
	sourceHash?: string;
}

/** The value EmDash's image fields store. */
export interface ImageValue {
	id: string;
	provider?: string;
	src?: string;
	previewUrl?: string;
	alt?: string;
	width?: number;
	height?: number;
	filename?: string;
	mimeType?: string;
	blurhash?: string;
	dominantColor?: string;
	meta?: Record<string, unknown>;
}

/** Reads a string option from the widget's schema `options`. */
export function stringOption(
	options: FieldWidgetProps["options"],
	key: string,
): string | undefined {
	if (!options || Array.isArray(options)) return undefined;
	const value = options[key];
	return typeof value === "string" && value ? value : undefined;
}
