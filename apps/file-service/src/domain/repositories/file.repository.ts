import { FileMetadata } from '../../types/file-metadata.type';

/** What URL building and object deletion need to know about a stored file. */
export interface StoredFile {
	id: string;
	isPublic: boolean;
	/** Widths of the resized copies (`<id>/w<width>.webp`), empty for non-images. */
	variantWidths: number[];
}

/** What variant generation needs to know about a file. */
export interface VariantSource extends StoredFile {
	mimeType: string;
}

export interface IFileRepository {
	// returns id
	create(fileMetadata: FileMetadata, isPublic: boolean, uploadedBy: string): Promise<string>;
	/** Returns how many rows were updated (unknown or already deleted ids are skipped). */
	incrementRef(ids: string[], count?: number): Promise<number>;
	decrementRef(files: { id: string; count?: number }[]): Promise<void>;
	/**
	 * Locks (`FOR UPDATE SKIP LOCKED`) up to `limit` unreferenced, non-system files untouched
	 * since `untouchedSince`. Must run in a transaction: concurrent reference updates on the
	 * locked rows wait until it ends.
	 */
	lockOrphanedFiles(untouchedSince: Date, limit: number): Promise<StoredFile[]>;
	/** Deletes the rows among `ids` that are still unreferenced and not system files. */
	removeOrphaned(ids: string[]): Promise<void>;
	getFilesPravicySettings(ids: string[]): Promise<StoredFile[]>;
	findVariantSource(id: string): Promise<VariantSource | null>;
	/**
	 * Records the generated variants and the original's pixel size. Returns false when the row is
	 * gone (deleted as an orphan meanwhile), so the caller can remove the objects it wrote.
	 */
	setVariants(
		id: string,
		variantWidths: number[],
		size: { width: number; height: number },
	): Promise<boolean>;
	/** The subset of `ids` whose recorded uploader is `userId`. */
	findIdsUploadedBy(ids: string[], userId: string): Promise<string[]>;
}

export const IFileRepositoryToken = Symbol('IFileRepository');
