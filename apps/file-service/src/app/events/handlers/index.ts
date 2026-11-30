import { FileAddedHandler } from './file-added.handler';
import { FileRemovedHandler } from './files-removed.handler';
import { ImageUploadedHandler } from './image-uploaded.handler';

export const IntegrationEventHandlers = [
	FileAddedHandler,
	FileRemovedHandler,
	ImageUploadedHandler,
];
