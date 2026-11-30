import { config } from './configs/config';
import { minioConfig } from './configs/minio.config';
import { IFileRepositoryToken } from './domain/repositories/file.repository';
import { ImageVariantsWorker } from './infra/jobs/image-variants.job';
import { FilePrismaRepositoryImpl } from './infra/repositories/file.prisma.repository.impl';
import { ClsPluginTransactional } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma-client/file';
import { DATABASE_SERVICE, DatabaseModule } from '@server/database';
import { LoggerModule } from '@server/logger';
import { ClsModule } from 'nestjs-cls';
import { NestMinioModule } from 'nestjs-minio';

const databaseModule = DatabaseModule.forRoot(PrismaClient);

/**
 * The app context of the 'image-variants' queue's forked child process (`image-worker.ts`): only
 * what resizing needs. It publishes nothing, so no RabbitMQ or outbox.
 */
@Module({
	imports: [
		ConfigModule.forRoot({
			envFilePath: ['apps/file-service/.env', '.env'], // nx serve runs from the workspace root
			expandVariables: true,
			cache: true,
			isGlobal: true,
			load: [config],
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
		NestMinioModule.registerAsync({ inject: [ConfigService], useFactory: minioConfig }),
		LoggerModule.forRoot({ appName: 'ImageWorker' }),
	],
	providers: [
		ImageVariantsWorker,
		{
			provide: IFileRepositoryToken,
			useClass: FilePrismaRepositoryImpl,
		},
	],
})
export class ImageWorkerModule {}
