import {
	IFileRepository,
	type ProcessingSource,
	type StoredFile,
} from '../../domain/repositories/file.repository';
import { FileContentStatus } from '../../enums/file-content-status.enum';
import { FileMetadata } from '../../types/file-metadata.type';
import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import { PrismaClient, FileContentStatus as PrismaFileContentStatus } from '@prisma-client/file';

const CONTENT_STATUS_FROM_DB: Record<PrismaFileContentStatus, FileContentStatus> = {
	PENDING: FileContentStatus.Pending,
	VERIFIED: FileContentStatus.Verified,
	REJECTED: FileContentStatus.Rejected,
};

@Injectable()
export class FilePrismaRepositoryImpl implements IFileRepository {
	constructor(private readonly txHost: TransactionHost<TransactionalAdapterPrisma<PrismaClient>>) {}

	async create(fileMetadata: FileMetadata, isPublic: boolean, uploadedBy: string): Promise<string> {
		const newFile = await this.txHost.tx.file.create({
			data: {
				size: fileMetadata.fileSize,
				name: fileMetadata.fileName,
				mimeType: fileMetadata.contentType,
				isPublic: isPublic,
				uploadedBy: uploadedBy,
			},
		});
		return newFile.id;
	}

	async incrementRef(ids: string[], count = 1): Promise<number> {
		const { count: updated } = await this.txHost.tx.file.updateMany({
			where: { id: { in: ids } },
			data: { refCount: { increment: count } },
		});
		return updated;
	}

	async decrementRef(files: { id: string; count?: number }[]): Promise<void> {
		// updateMany skips unknown ids (count 0) instead of throwing P2025, so one stale id
		// can't roll back the other decrements. Sequential: they share one transaction.
		for (const { id, count = 1 } of files) {
			await this.txHost.tx.file.updateMany({
				where: { id: id },
				data: { refCount: { decrement: count } },
			});
		}
		// Never below 0: a duplicate removal (e.g. a legacy event with no inbox id) must not leave
		// a debt that swallows the next reference. Same transaction, so the rows are still locked.
		if (files.length === 0) return;
		await this.txHost.tx.file.updateMany({
			where: { id: { in: files.map(f => f.id) }, refCount: { lt: 0 } },
			data: { refCount: 0 },
		});
	}

	async lockOrphanedFiles(untouchedSince: Date, limit: number): Promise<StoredFile[]> {
		// `updatedAt` is a UTC timestamp without time zone, so compare against the UTC wall time.
		const rows = await this.txHost.tx.$queryRaw<
			{ id: string; isPublic: boolean; variantWidths: number[] | null }[]
		>`
			SELECT "id", "isPublic", "variant_widths" AS "variantWidths" FROM "files"
			WHERE "ref_count" <= 0 AND "is_system" = false
				AND "updatedAt" < ${untouchedSince.toISOString()}::timestamp
			ORDER BY "updatedAt"
			LIMIT ${limit} FOR UPDATE SKIP LOCKED`;
		return rows.map(r => ({
			id: r.id,
			isPublic: r.isPublic,
			variantWidths: r.variantWidths ?? [],
		}));
	}

	async removeOrphaned(ids: string[]): Promise<void> {
		if (ids.length === 0) return;
		await this.txHost.tx.file.deleteMany({
			where: { id: { in: ids }, refCount: { lte: 0 }, isSystem: false },
		});
	}

	async getFilesPravicySettings(ids: string[]): Promise<StoredFile[]> {
		return await this.txHost.tx.file.findMany({
			where: { id: { in: ids }, contentStatus: FileContentStatus.Verified },
			select: { id: true, isPublic: true, variantWidths: true },
		});
	}

	async findForProcessing(id: string): Promise<ProcessingSource | null> {
		const file = await this.txHost.tx.file.findUnique({
			where: { id: id },
			select: {
				id: true,
				isPublic: true,
				variantWidths: true,
				mimeType: true,
				contentStatus: true,
			},
		});
		return file && { ...file, contentStatus: CONTENT_STATUS_FROM_DB[file.contentStatus] };
	}

	async settleContentStatus(
		id: string,
		status: FileContentStatus.Verified | FileContentStatus.Rejected,
	): Promise<boolean> {
		const { count } = await this.txHost.tx.file.updateMany({
			where: { id: id, contentStatus: FileContentStatus.Pending },
			data: { contentStatus: status },
		});
		return count > 0;
	}

	async findPendingIds(touchedAfter: Date, touchedBefore: Date, limit: number): Promise<string[]> {
		const rows = await this.txHost.tx.file.findMany({
			where: {
				contentStatus: FileContentStatus.Pending,
				updatedAt: { gt: touchedAfter, lt: touchedBefore },
			},
			orderBy: { updatedAt: 'asc' },
			take: limit,
			select: { id: true },
		});
		return rows.map(r => r.id);
	}

	async setVariants(
		id: string,
		variantWidths: number[],
		size: { width: number; height: number },
	): Promise<boolean> {
		// updateMany: a deleted row is a 0 count, not a P2025 error. (`@updatedAt` moves, which
		// only matters for orphans; processing runs right after the upload anyway.)
		const { count } = await this.txHost.tx.file.updateMany({
			where: { id: id },
			data: {
				variantWidths: variantWidths,
				width: size.width,
				height: size.height,
			},
		});
		return count > 0;
	}

	async findIdsUploadedBy(ids: string[], userId: string): Promise<string[]> {
		const rows = await this.txHost.tx.file.findMany({
			where: { id: { in: ids }, uploadedBy: userId },
			select: { id: true },
		});
		return rows.map(r => r.id);
	}
}
