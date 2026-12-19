export interface InfraService {
	name: string;
	host: string;
	port: number;
	note: string;
}

export type ServiceKind = 'http' | 'grpc' | 'grpc+http' | 'worker';

export interface AppService {
	name: string;
	kind: ServiceKind;
	workspace: string;
	envExample: string;
	envFile: string;
	defaultPort: number | null;
	portEnv: string | null;
	healthPortEnv?: string;
	defaultHealthPort?: number;
	httpPortEnv?: string;
	defaultHttpPort?: number;
	healthPath?: string;
	dependsOn?: string[];
	db?: string;
	optional?: boolean;
	note?: string;
}

export const INFRA: {
	composeFile: string;
	envFile: string;
	services: InfraService[];
} = {
	composeFile: 'docker/docker-compose.db.yaml',
	envFile: 'docker/.env',
	services: [
		{
			name: 'postgres',
			host: 'localhost',
			port: 5433,
			note: 'Postgres (host port, from docker/.env)',
		},
		{
			name: 'redis',
			host: 'localhost',
			port: 6380,
			note: 'Redis + RedisInsight (8002)',
		},
		{
			name: 'rabbitmq',
			host: 'localhost',
			port: 5672,
			note: 'RabbitMQ (management 15672)',
		},
		{
			name: 'minio',
			host: 'localhost',
			port: 9000,
			note: 'MinIO API (console 9001)',
		},
		{
			name: 'adminer',
			host: 'localhost',
			port: 8090,
			note: 'Adminer DB UI',
		},
	],
};

export const SERVICES: AppService[] = [
	{
		name: 'gateway',
		kind: 'http',
		workspace: 'gateway',
		envExample: 'apps/gateway/.env.example',
		envFile: 'apps/gateway/.env',
		defaultPort: 3000,
		portEnv: 'PORT',
		healthPath: '/health/ready',
		dependsOn: [
			'auth',
			'authorization',
			'exam',
			'file-service',
			'achievement',
			'notification',
			'resource',
			'live',
		],
	},
	{
		name: 'auth',
		kind: 'grpc',
		workspace: 'auth',
		envExample: 'apps/auth/.env.example',
		envFile: 'apps/auth/.env',
		defaultPort: 50051,
		portEnv: 'PORT',
		healthPortEnv: 'HEALTH_PORT',
		defaultHealthPort: 9101,
		healthPath: '/health/ready',
		db: 'auth_db',
	},
	{
		name: 'authorization',
		kind: 'grpc',
		workspace: 'authorization',
		envExample: 'apps/authorization/.env.example',
		envFile: 'apps/authorization/.env',
		defaultPort: 50052,
		portEnv: 'PORT',
		healthPortEnv: 'HEALTH_PORT',
		defaultHealthPort: 9108,
		healthPath: '/health/ready',
		db: 'authorization_db',
	},
	{
		name: 'exam',
		kind: 'grpc',
		workspace: 'exam',
		envExample: 'apps/exam/.env.example',
		envFile: 'apps/exam/.env',
		defaultPort: 50053,
		portEnv: 'PORT',
		healthPortEnv: 'HEALTH_PORT',
		defaultHealthPort: 9102,
		healthPath: '/health/ready',
		db: 'exam_db',
	},
	{
		name: 'achievement',
		kind: 'grpc',
		workspace: 'achievement',
		envExample: 'apps/achievement/.env.example',
		envFile: 'apps/achievement/.env',
		defaultPort: 50054,
		portEnv: 'PORT',
		healthPortEnv: 'HEALTH_PORT',
		defaultHealthPort: 9103,
		healthPath: '/health/ready',
		db: 'achievement_db',
	},
	{
		name: 'resource',
		kind: 'grpc',
		workspace: 'resource',
		envExample: 'apps/resource/.env.example',
		envFile: 'apps/resource/.env',
		defaultPort: 50055,
		portEnv: 'PORT',
		healthPortEnv: 'HEALTH_PORT',
		defaultHealthPort: 9104,
		healthPath: '/health/ready',
		db: 'resource_db',
	},
	{
		name: 'file-service',
		kind: 'grpc',
		workspace: 'file-service',
		envExample: 'apps/file-service/.env.example',
		envFile: 'apps/file-service/.env',
		defaultPort: 50056,
		portEnv: 'PORT',
		healthPortEnv: 'HEALTH_PORT',
		defaultHealthPort: 9106,
		healthPath: '/health/ready',
		db: 'file_db',
	},
	{
		name: 'live',
		kind: 'grpc+http',
		workspace: 'live',
		envExample: 'apps/live/.env.example',
		envFile: 'apps/live/.env',
		defaultPort: 50057,
		portEnv: 'GRPC_PORT',
		httpPortEnv: 'HTTP_PORT',
		defaultHttpPort: 1511,
		healthPath: '/health/ready',
		db: 'live_db',
		note: 'health on HTTP_PORT',
	},
	{
		name: 'notification',
		kind: 'grpc+http',
		workspace: 'notification',
		envExample: 'apps/notification/.env.example',
		envFile: 'apps/notification/.env',
		defaultPort: 50060,
		portEnv: 'GRPC_PORT',
		httpPortEnv: 'HTTP_PORT',
		defaultHttpPort: 50061,
		healthPath: '/health/ready',
		db: 'notification_db',
		note: 'health on HTTP_PORT',
	},
	{
		name: 'mock-ai-scorer',
		kind: 'worker',
		workspace: 'mock-ai-scorer',
		envExample: 'apps/mock-ai-scorer/.env.example',
		envFile: 'apps/mock-ai-scorer/.env',
		defaultPort: null,
		portEnv: null,
		healthPortEnv: 'HEALTH_PORT',
		defaultHealthPort: 9110,
		healthPath: '/health/ready',
		optional: true,
		note: 'dev-only; do not run with the real AI scorer',
	},
];

export const SERVICE_BY_NAME = new Map<string, AppService>(
	SERVICES.map(service => [service.name, service]),
);
