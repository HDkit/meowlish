// a resolved file: its URL plus resized WebP copies when it is an image (narrowest first)
export type FileAsset = {
	url: string;
	variants: { width: number; url: string }[];
};
