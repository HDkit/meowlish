import { FileContentStatus } from '../../enums/file-content-status.enum';
import { FileMetadata } from '../../types/file-metadata.type';

/** What URL building and object deletion need to know about a stored file. */
export interface StoredFile {
	id: string;
	isPublic: boolean;
	/** Widths of the resized copies (`<id>/w<width>.webp`), empty for non-images. */
	variantWidths: number[];
}

/** What content verification and variant generation need to know about a file. */
export interface ProcessingSource extends StoredFile {
	mimeType: string;
	contentStatus: FileContentStatus;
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
	/** The VERIFIED files among `ids` (pending and rejected ones are never served). */
	getFilesPravicySettings(ids: string[]): Promise<StoredFile[]>;
	findForProcessing(id: string): Promise<ProcessingSource | null>;
	/**
	 * Moves a PENDING file to `status`. Returns false when it isn't PENDING (any more), so a
	 * redelivered job doesn't act twice.
	 */
	settleContentStatus(
		id: string,
		status: FileContentStatus.Verified | FileContentStatus.Rejected,
	): Promise<boolean>;
	/** Ids of PENDING files last touched between `touchedAfter` and `touchedBefore`, oldest first. */
	findPendingIds(touchedAfter: Date, touchedBefore: Date, limit: number): Promise<string[]>;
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
