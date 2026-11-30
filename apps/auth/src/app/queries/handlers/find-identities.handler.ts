import { FILE_CLIENT } from '../../../constants/file';
import {
	type IIdentityReadRepository,
	IIdentityReadRepositoryToken,
} from '../../../domain/repositories/identity.read.repository';
import {
	FindIdentitiesCursor,
	FindIdentitiesQuery,
	FindIdentitiesQueryResult,
} from '../auth.find-identities.query';
import { Inject, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { ClientGrpc } from '@nestjs/microservices';
import { file } from '@server/generated';
import { CursorPaginationFactory, CursorPaginationHelper } from '@server/utils';
import { firstValueFrom } from 'rxjs';

@QueryHandler(FindIdentitiesQuery)
export class FindIdentitiesQueryHandler
	implements IQueryHandler<FindIdentitiesQuery>, OnModuleInit
{
	private readonly cursorPaginationHelper: CursorPaginationHelper;
	private fileService!: file.FileServiceClient;

	constructor(
		cursorPaginationFactory: CursorPaginationFactory,
		@Inject(IIdentityReadRepositoryToken)
		private readonly identityReadRepository: IIdentityReadRepository,
		@Inject(FILE_CLIENT) private readonly fileClient: ClientGrpc,
	) {
		this.cursorPaginationHelper = cursorPaginationFactory.create('FindIdentities');
	}

	onModuleInit() {
		this.fileService = this.fileClient.getService<file.FileServiceClient>(file.FILE_SERVICE_NAME);
	}

	async execute(query: FindIdentitiesQuery): Promise<FindIdentitiesQueryResult> {
		const payload = query.payload;
		const decodedCursor =
			payload.cursor ?
				this.cursorPaginationHelper.decodeCursor<FindIdentitiesCursor>(payload.cursor)
			:	undefined;

		const inUseIdentifier =
			decodedCursor?.usernameOrCredentialOrId ?? payload.usernameOrCredentialOrId;
		const inUseHasRoles = decodedCursor?.hasRoles ?? payload.hasRoles;
		const inUseHasPerms = decodedCursor?.hasPerms ?? payload.hasPerms;
		// A request may narrow a cursor to usernames, never widen it.
		const usernameOnly = !!(payload.usernameOnly || decodedCursor?.usernameOnly);
		const inUseLimit = payload.limit ?? decodedCursor?.limit ?? 10;
		const direction = decodedCursor?.direction ?? 1;

		const identities = await this.identityReadRepository.findIdentities({
			usernameOrCredentialIdentifierOrId: inUseIdentifier,
			hasRoles: inUseHasRoles,
			hasPerms: inUseHasPerms,
			usernameOnly: usernameOnly,
			lastId: decodedCursor?.lastId,
			limit: inUseLimit,
			direction: direction,
		});

		try {
			const ids = identities.map(i => i.avatarUrl).filter((i): i is string => !!i);
			const urlMap = await firstValueFrom(this.fileService.getUrls({ ids: [...ids] }));
			identities.forEach(i => {
				if (!i.avatarUrl) return;
				i.avatarVariants = urlMap.variants[i.avatarUrl]?.items ?? [];
				i.avatarUrl = urlMap.urls[i.avatarUrl];
			});
		} catch {
			throw new ServiceUnavailableException('Cannot access File sub-service');
		}

		const encodedNextCursor = this.cursorPaginationHelper.encodeCursor<FindIdentitiesCursor>({
			usernameOrCredentialOrId: inUseIdentifier,
			usernameOnly: usernameOnly,
			hasRoles: inUseHasRoles,
			hasPerms: inUseHasPerms,
			lastId: identities.at(-1)?.id,
			direction: 1,
			limit: inUseLimit,
		});
		const encodedPrevCursor = this.cursorPaginationHelper.encodeCursor<FindIdentitiesCursor>({
			usernameOrCredentialOrId: inUseIdentifier,
			usernameOnly: usernameOnly,
			hasRoles: inUseHasRoles,
			hasPerms: inUseHasPerms,
			lastId: identities.at(0)?.id,
			direction: -1,
			limit: inUseLimit,
		});

		return {
			identities: identities,
			nextCursor: encodedNextCursor,
			prevCursor: encodedPrevCursor,
		};
	}
}
