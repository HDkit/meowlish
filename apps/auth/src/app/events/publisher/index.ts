import { FileAddedPublisher } from './file-added.publisher';
import { FilesRemovedScheduler } from './files-removed.publisher';
import { IdentityLockedPublisher } from './identity-locked.publisher';
import { UserLoggedInPublisher } from './logged-in.publisher';

export const IntegrationEventPublishers = [
	UserLoggedInPublisher,
	FilesRemovedScheduler,
	FileAddedPublisher,
	IdentityLockedPublisher,
];
