/** How many leading bytes `matchesDeclaredType` needs. */
export const CONTENT_SIGNATURE_BYTES = 16;

const startsWith = (head: Uint8Array, bytes: readonly number[], offset = 0): boolean =>
	head.length >= offset + bytes.length && bytes.every((b, i) => head[offset + i] === b);

const ascii = (text: string): number[] => [...text].map(c => c.charCodeAt(0));

/**
 * Magic-byte check for each MIME type uploads may declare (`FileService.ALLOWED_MIME_TYPES`): the
 * presigned POST only pins the Content-Type header, so this is what stops, say, an HTML page
 * uploaded as `image/png`. Unknown types never match.
 */
const SIGNATURES: Record<string, (head: Uint8Array) => boolean> = {
	'image/jpeg': head => startsWith(head, [0xff, 0xd8, 0xff]),
	'image/png': head => startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
	'application/pdf': head => startsWith(head, ascii('%PDF-')),
	// ISO base media: a box size, then the `ftyp` box type
	'video/mp4': head => startsWith(head, ascii('ftyp'), 4),
	// an ID3v2 tag, or straight into an MPEG audio frame (11 sync bits)
	'audio/mpeg': head =>
		startsWith(head, ascii('ID3')) ||
		(head.length >= 2 && head[0] === 0xff && (head[1] & 0xe0) === 0xe0),
};

/** Whether the file's first bytes are what its declared MIME type says it is. */
export function matchesDeclaredType(mimeType: string, head: Uint8Array): boolean {
	return SIGNATURES[mimeType]?.(head) ?? false;
}
