import { FilesRemovedPublisher } from './app/events/publishers/files-removed.publisher';
import { config } from './configs/config';
import { IFileRepositoryToken } from './domain/repositories/file.repository';
import { FilePrismaRepositoryImpl } from './infra/repositories/file.prisma.repository.impl';
import { ClsPluginTransactional } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaClient } from '@prisma-client/exam';
import { DATABASE_SERVICE, DatabaseModule } from '@server/database';
import { LoggerModule } from '@server/logger';
import { MessagingModule } from '@server/messaging';
import { ClsModule } from 'nestjs-cls';

const databaseModule = DatabaseModule.forRoot(PrismaClient);

/**
 * The app context of the BullMQ worker thread (`worker.ts`): only what the 'exam' queue's jobs
 * need. It writes to the outbox but runs no relay; the main app's relay publishes those rows.
 */
@Module({
	imports: [
		ConfigModule.forRoot({
			envFilePath: ['apps/exam/.env', '.env'], // nx serve runs from the workspace root
			expandVariables: true,
			cache: true,
			isGlobal: true,
			load: [config],
		}),
		MessagingModule.forRoot({
			serviceName: 'exam',
			prismaToken: DATABASE_SERVICE,
			relay: false,
			imports: [databaseModule],
		}),
		ClsModule.forRoot({
			global: true,
			plugins: [
				new ClsPluginTransactional({
					imports: [databaseModule],
					adapter: new TransactionalAdapterPrisma({
						prismaInjectionToken: DATABASE_SERVICE,
						sqlFlavor: 'postgresql',
					}),
				}),
			],
		}),
		LoggerModule.forRoot({ appName: 'ExamWorker' }),
	],
	providers: [
		FilesRemovedPublisher,
		{
			provide: IFileRepositoryToken,
			useClass: FilePrismaRepositoryImpl,
		},
	],
})
export class WorkerModule {}
