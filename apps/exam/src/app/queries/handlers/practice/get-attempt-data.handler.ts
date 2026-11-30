import { FILE_CLIENT } from '../../../../constants/file';
import { AttemptSavedData } from '../../../../domain/read-models/practice/attempt-save-data.read-model';
import {
	type IPracticeReadRepository,
	IPracticeReadRepositoryToken,
} from '../../../../domain/repositories/practice.read.repository';
import { type FileUrlMap, resolveFiles } from '../../../functions/resolve-files';
import { GetAttemptDataQuery } from '../../practice/exam.get-attempt-data.query';
import {
	ConflictException,
	Inject,
	NotFoundException,
	ServiceUnavailableException,
} from '@nestjs/common';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { ClientGrpc } from '@nestjs/microservices';
import { file } from '@server/generated';
import { firstValueFrom } from 'rxjs';

@QueryHandler(GetAttemptDataQuery)
export class GetAttemptDataQueryHandler implements IQueryHandler<GetAttemptDataQuery> {
	private fileService!: file.FileServiceClient;

	constructor(
		@Inject(IPracticeReadRepositoryToken)
		private readonly practiceReadRepository: IPracticeReadRepository,
		@Inject(FILE_CLIENT) private readonly fileClient: ClientGrpc,
	) {}

	onModuleInit() {
		this.fileService = this.fileClient.getService<file.FileServiceClient>(file.FILE_SERVICE_NAME);
	}

	async execute(query: GetAttemptDataQuery): Promise<AttemptSavedData> {
		const payload = query.payload;
		const data = await this.practiceReadRepository.getAttemptSavedData(payload.attemptId);

		if (!data) {
			// Only unfinished attempts have saved data. The caller has already checked ownership, so
			// an attempt that still exists here is a finished one: 409, so the client can send the
			// user to its result instead of treating it as missing.
			if (await this.practiceReadRepository.getAttemptOwner(payload.attemptId)) {
				throw new ConflictException('Attempt already submitted');
			}
			throw new NotFoundException('Attempt not found');
		}

		const ids = new Set<string>();
		this.treeVisitor(data.sections, this.collectFileIds.bind(this), ids);
		try {
			const urlMap = await firstValueFrom(this.fileService.getUrls({ ids: [...ids] }));
			this.treeVisitor(data.sections, this.assignFiles.bind(this), urlMap);
		} catch {
			throw new ServiceUnavailableException('Cannot access File sub-service');
		}
		return data;
	}

	treeVisitor<TArgs extends unknown[]>(
		tree: AttemptSavedData['sections'],
		callback: (
			node:
				| AttemptSavedData['sections'][number]
				| AttemptSavedData['sections'][number]['questions'][number],
			...args: TArgs
		) => void,
		...args: TArgs
	) {
		for (const section of tree) {
			callback(section, ...args);
			for (const question of section.questions) callback(question, ...args);
			if (section.sections.length > 0) this.treeVisitor(section.sections, callback, ...args);
		}
	}

	collectFileIds(
		node:
			| AttemptSavedData['sections'][number]
			| AttemptSavedData['sections'][number]['questions'][number],
		ids: Set<string>,
	): void {
		for (const id of node.fileUrls) ids.add(id);
	}

	assignFiles(
		node:
			| AttemptSavedData['sections'][number]
			| AttemptSavedData['sections'][number]['questions'][number],
		urlMap: FileUrlMap,
	): void {
		const { fileUrls, files } = resolveFiles(node.fileUrls, urlMap);
		node.fileUrls = fileUrls;
		node.files = files;
	}
}
