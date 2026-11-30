import { FILE_ADDED_QUEUE } from '../app/events/handlers/file-added.handler';
import { FILES_REMOVED_QUEUE } from '../app/events/handlers/files-removed.handler';
import { IMAGE_UPLOADED_QUEUE } from '../app/events/handlers/image-uploaded.handler';
import { IEnvVars } from './config';
import { MessageHandlerErrorBehavior, RabbitMQConfig } from '@golevelup/nestjs-rabbitmq';
import { ConfigService } from '@nestjs/config';
import { defaultRmqExchanges } from '@server/utils';

export const rmqSubConfig = (configService: ConfigService<IEnvVars>): RabbitMQConfig => {
	const rmqConfig = configService.getOrThrow('messageQueue', { infer: true });
	return {
		name: 'sub',
		exchanges: [...defaultRmqExchanges],
		queues: [
			...FILE_ADDED_QUEUE.queues,
			...FILES_REMOVED_QUEUE.queues,
			...IMAGE_UPLOADED_QUEUE.queues,
		],
		uri: `amqp://${rmqConfig.user}:${rmqConfig.password}@${rmqConfig.host}:${rmqConfig.port}`,
		connectionInitOptions: { wait: true },
		defaultSubscribeErrorBehavior: MessageHandlerErrorBehavior.NACK, // no requeue for this service specifically
	};
};
