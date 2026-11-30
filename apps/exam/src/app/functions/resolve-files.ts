import { type FileAsset } from '../../domain/read-models/practice/file-asset.read-model';

// the parts of file-service's GetUrls response this needs
export type FileUrlMap = {
	urls: { [id: string]: string };
	variants: { [id: string]: { items: FileAsset['variants'] } | undefined };
};

/**
 * Resolves file ids into `fileUrls` (plain URLs) and `files` (URL + resized image copies), in the
 * ids' order. Ids file-service returned no URL for are dropped from both, so the two stay aligned.
 */
export function resolveFiles(
	ids: string[],
	urlMap: FileUrlMap,
): { fileUrls: string[]; files: FileAsset[] } {
	const files = ids
		.filter(id => urlMap.urls[id])
		.map(id => ({ url: urlMap.urls[id], variants: urlMap.variants[id]?.items ?? [] }));
	return { fileUrls: files.map(f => f.url), files: files };
}
