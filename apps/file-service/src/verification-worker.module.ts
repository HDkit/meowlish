import { FILE_VERIFICATION_QUEUE } from './app/services/file-verification';
import { IMAGE_VARIANTS_QUEUE } from './app/services/image-variants';
import { bullConfig } from './configs/bullmq.config';
import { config } from './configs/config';
import { minioConfig } from './configs/minio.config';
import { IFileRepositoryToken } from './domain/repositories/file.repository';
import { ContentVerificationWorker } from './infra/jobs/content-verification.job';
import { FilePrismaRepositoryImpl } from './infra/repositories/file.prisma.repository.impl';
import { ClsPluginTransactional } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma-client/file';
import { DATABASE_SERVICE, DatabaseModule } from '@server/database';
import { LoggerModule } from '@server/logger';
import { ClsModule } from 'nestjs-cls';
import { NestMinioModule } from 'nestjs-minio';

const databaseModule = DatabaseModule.forRoot(PrismaClient);

/**
 * The app context of the 'file-verification' queue's worker thread (`verification-worker.ts`): the
 * file rows, MinIO, and producers for its own queue (sweep) and 'image-variants' (no processors
 * here; the main app runs those).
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
		BullModule.forRootAsync({ inject: [ConfigService], useFactory: bullConfig }),
		BullModule.registerQueue({ name: FILE_VERIFICATION_QUEUE }, { name: IMAGE_VARIANTS_QUEUE }),
		NestMinioModule.registerAsync({ inject: [ConfigService], useFactory: minioConfig }),
		LoggerModule.forRoot({ appName: 'VerificationWorker' }),
	],
	providers: [
		ContentVerificationWorker,
		{
			provide: IFileRepositoryToken,
			useClass: FilePrismaRepositoryImpl,
		},
	],
})
export class VerificationWorkerModule {}
