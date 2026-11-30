import { FileAddedHandler } from './file-added.handler';
import { FileUploadedHandler } from './file-uploaded.handler';
import { FileRemovedHandler } from './files-removed.handler';

export const IntegrationEventHandlers = [FileAddedHandler, FileRemovedHandler, FileUploadedHandler];
