import { type AppService, INFRA } from './services.mts';
import {
	type ChildProcess,
	type SpawnOptions,
	type SpawnSyncOptions,
	spawn,
	spawnSync,
} from 'node:child_process';
import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createConnection } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');

export function p(...parts: string[]): string {
	return resolve(ROOT, ...parts);
}

/** Minimal dotenv reader. Handles multi-line quoted PEM values used for JWT keys. */
export function readEnvFile(file: string): Record<string, string> {
	if (!existsSync(file)) return {};
	const lines = readFileSync(file, 'utf8').split(/\r?\n/);
	const out: Record<string, string> = {};

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i].trim();
		if (!line || line.startsWith('#')) continue;
		const eq = line.indexOf('=');
		if (eq === -1) continue;

		const key = line.slice(0, eq).trim();
		let value = line.slice(eq + 1).replace(/^\s+/, '');
		const quote = value[0];

		if (quote === '"' || quote === "'") {
			let contents = value.slice(1);
			while (true) {
				const end = contents.indexOf(quote);
				if (end !== -1) {
					contents = contents.slice(0, end);
					break;
				}
				i += 1;
				if (i >= lines.length) break;
				contents += '\n' + lines[i];
			}
			value = contents;
			out[key] = value;
		} else {
			const comment = value.search(/\s+#/);
			if (comment !== -1) value = value.slice(0, comment);
			out[key] = value.trim();
		}
	}

	return out;
}

/** Replace one env key in place, preserving comments and multi-line quoted values. */
export function setEnvValue(file: string, key: string, value: string): void {
	const raw = existsSync(file) ? readFileSync(file, 'utf8') : '';
	const lines = raw.split(/\r?\n/);
	const out: string[] = [];
	let i = 0;
	let replaced = false;

	while (i < lines.length) {
		const line = lines[i];
		const match = line.match(/^\s*([A-Z0-9_]+)\s*=/);
		if (match && match[1] === key) {
			out.push(`${key}="${value.trim()}"`);
			replaced = true;
			i += 1;

			const quoteMatch = line.match(/=\s*(["'])/);
			const quote = quoteMatch?.[1] ?? '"';
			const afterQuote = line.slice((quoteMatch?.index ?? 0) + 1 + quote.length);
			if (!afterQuote.includes(quote)) {
				while (i < lines.length && !lines[i].includes(quote)) i += 1;
				if (i < lines.length) i += 1;
			}
			continue;
		}
		out.push(line);
		i += 1;
	}

	if (!replaced) {
		if (out.length > 0 && out[out.length - 1] !== '') out.push('');
		out.push(`${key}="${value.trim()}"`);
	}
	writeFileSync(file, out.join('\n').replace(/\n+$/, '\n'));
}

export interface LoadedEnv extends Record<string, string | boolean> {
	__hasEnv: boolean;
}

export function readEnvForService(svc: AppService): LoadedEnv {
	const env = readEnvFile(p(svc.envFile));
	const example = readEnvFile(p(svc.envExample));
	return { ...example, ...env, __hasEnv: existsSync(p(svc.envFile)) };
}

function envString(env: LoadedEnv, key: string | null | undefined): string | undefined {
	if (!key) return undefined;
	const value = env[key];
	return typeof value === 'string' ? value : undefined;
}

export function servicePort(svc: AppService): number | null {
	const raw = envString(readEnvForService(svc), svc.portEnv);
	if (raw) {
		const value = Number(raw);
		if (Number.isFinite(value) && value > 0) return value;
	}
	return svc.defaultPort;
}

export function serviceHealthPort(svc: AppService): number | null {
	const env = readEnvForService(svc);
	if (svc.kind === 'http') return servicePort(svc);

	const httpRaw = envString(env, svc.httpPortEnv);
	if (httpRaw) {
		const value = Number(httpRaw);
		if (Number.isFinite(value) && value > 0) return value;
	}
	if (svc.defaultHttpPort) return svc.defaultHttpPort;

	const healthRaw = envString(env, svc.healthPortEnv);
	if (healthRaw) {
		const value = Number(healthRaw);
		if (Number.isFinite(value) && value > 0) return value;
	}
	return svc.defaultHealthPort ?? null;
}

export function serviceHealthUrl(svc: AppService): string | null {
	const port = serviceHealthPort(svc);
	if (!port) return null;
	return `http://127.0.0.1:${port}${svc.healthPath || '/health/ready'}`;
}

export interface TcpResult {
	ok: boolean;
	error?: string;
}

export function checkTcp(host: string, port: number, timeoutMs = 800): Promise<TcpResult> {
	return new Promise(resolvePromise => {
		const socket = createConnection({ host, port });
		let done = false;
		const finish = (result: TcpResult) => {
			if (done) return;
			done = true;
			socket.destroy();
			resolvePromise(result);
		};
		socket.setTimeout(timeoutMs);
		socket.on('connect', () => finish({ ok: true }));
		socket.on('timeout', () => finish({ ok: false, error: 'timeout' }));
		socket.on('error', err =>
			finish({ ok: false, error: 'code' in err ? String(err.code) : err.message }),
		);
	});
}

export interface HttpResult {
	ok: boolean;
	status?: number;
	body?: string;
	error?: string;
}

export function checkHttp(url: string, timeoutMs = 1500): Promise<HttpResult> {
	return new Promise(resolvePromise => {
		const req = http.get(url, res => {
			const chunks: Buffer[] = [];
			res.on('data', chunk => chunks.push(Buffer.from(chunk)));
			res.on('end', () => {
				const body = Buffer.concat(chunks).toString('utf8').slice(0, 300);
				const status = res.statusCode ?? 0;
				resolvePromise({
					ok: status >= 200 && status < 300,
					status,
					body,
				});
			});
		});
		req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
		req.on('error', err => resolvePromise({ ok: false, error: err.message }));
	});
}

export async function waitFor(
	check: () => Promise<boolean>,
	timeoutMs: number,
	intervalMs = 250,
): Promise<boolean> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (await check()) return true;
		await new Promise(resolvePromise => setTimeout(resolvePromise, intervalMs));
	}
	return false;
}

export function fmtStatus(ok: boolean): 'UP' | 'DOWN' {
	return ok ? 'UP' : 'DOWN';
}

export function pad(value: unknown, width: number): string {
	const text = String(value ?? '');
	return text.length >= width ? text : text + ' '.repeat(width - text.length);
}

export function run(command: string, args: string[], opts: SpawnSyncOptions = {}): number {
	const result = spawnSync(command, args, {
		cwd: ROOT,
		stdio: 'inherit',
		env: { ...process.env, ...(opts.env || {}) },
		...opts,
	});
	return result.status ?? 1;
}

export function runChecked(command: string, args: string[], opts: SpawnSyncOptions = {}): void {
	const status = run(command, args, opts);
	if (status !== 0) throw new Error(`${command} ${args.join(' ')} failed with exit ${status}`);
}

export function spawnLogged(
	command: string,
	args: string[],
	opts: SpawnOptions = {},
): ChildProcess {
	return spawn(command, args, {
		cwd: ROOT,
		stdio: 'inherit',
		env: { ...process.env, ...(opts.env || {}) },
		...opts,
	});
}

export function dockerComposeArgs(
	args: string[],
	composeFile = INFRA.composeFile,
	envFile = INFRA.envFile,
): string[] {
	const project = process.env.COMPOSE_PROJECT_NAME || 'meowlish';
	const base = ['compose', '-p', project, '-f', composeFile];
	if (existsSync(p(envFile))) base.push('--env-file', envFile);
	return [...base, ...args];
}

export function which(command: string): string | null {
	const result = spawnSync('sh', ['-lc', `command -v ${command}`], {
		cwd: ROOT,
		encoding: 'utf8',
	});
	return result.status === 0 ? result.stdout.trim() : null;
}

export function readInfraEnv(): Record<string, string> {
	return { ...readEnvFile(p('docker/.env.example')), ...readEnvFile(p('docker/.env')) };
}

export interface InfraEndpoint {
	name: string;
	host: string;
	port: number;
	note: string;
}

export function infraEndpoints(): InfraEndpoint[] {
	const env = readInfraEnv();
	const override = (name: string, fallback: number) => {
		const value = Number(env[name]);
		return Number.isFinite(value) && value > 0 ? value : fallback;
	};
	const ports: Record<string, number> = {
		postgres: override('POSTGRES_PORT', 5433),
		redis: override('REDIS_PORT', 6380),
		rabbitmq: override('RABBITMQ_PORT', 5672),
		minio: override('MINIO_PORT', 9000),
		adminer: override('ADMINER_PORT', 8090),
	};
	return INFRA.services.map(service => ({ ...service, port: ports[service.name] ?? service.port }));
}

export function copyIfMissing(src: string, dest: string): { dest: string; created: boolean } {
	if (existsSync(dest)) return { dest, created: false };
	copyFileSync(src, dest);
	return { dest, created: true };
}

export function isPlaceholderPem(value: unknown, kind: 'private' | 'public'): boolean {
	const text = String(value ?? '').trim();
	if (!text || text.includes('...')) return true;
	const marker = kind === 'private' ? 'PRIVATE KEY' : 'PUBLIC KEY';
	return (
		!text.includes(`BEGIN ${marker}`) ||
		!text.includes(`END ${marker}`) ||
		text.split('\n').length < 3
	);
}

/** Generate a local-only dev RSA pair and fill missing/placeholder JWT env values. */
export function ensureDevJwtKeys(): boolean {
	const authFile = p('apps/auth/.env');
	const gatewayFile = p('apps/gateway/.env');
	const liveFile = p('apps/live/.env');
	const servicesFile = p('docker/.env.services');

	const auth = readEnvFile(authFile);
	const gateway = readEnvFile(gatewayFile);
	const live = readEnvFile(liveFile);
	const services = readEnvFile(servicesFile);

	const needsPrivate = isPlaceholderPem(auth.JWT_PRIVATE_KEY, 'private');
	const needsGateway = isPlaceholderPem(gateway.JWT_PUBLIC_KEY, 'public');
	const needsLive = isPlaceholderPem(live.JWT_PUBLIC_KEY, 'public');
	const needsSharedPrivate = isPlaceholderPem(services.JWT_PRIVATE_KEY, 'private');
	const needsSharedPublic = isPlaceholderPem(services.JWT_PUBLIC_KEY, 'public');

	if (!needsPrivate && !needsGateway && !needsLive && !needsSharedPrivate && !needsSharedPublic) {
		return false;
	}

	let privateKey = needsPrivate ? '' : String(auth.JWT_PRIVATE_KEY).trim();
	let publicKey = '';
	if (needsPrivate || !privateKey) {
		const pair = generateKeyPairSync('rsa', {
			modulusLength: 2048,
			publicKeyEncoding: { type: 'spki', format: 'pem' },
			privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
		});
		privateKey = pair.privateKey.trim();
		publicKey = pair.publicKey.trim();
	} else {
		publicKey = createPublicKey(privateKey)
			.export({ type: 'spki', format: 'pem' })
			.toString()
			.trim();
	}

	if (needsPrivate) setEnvValue(authFile, 'JWT_PRIVATE_KEY', privateKey);
	if (needsGateway) setEnvValue(gatewayFile, 'JWT_PUBLIC_KEY', publicKey);
	if (needsLive) setEnvValue(liveFile, 'JWT_PUBLIC_KEY', publicKey);
	if (existsSync(servicesFile)) {
		if (needsSharedPrivate) setEnvValue(servicesFile, 'JWT_PRIVATE_KEY', privateKey);
		if (needsSharedPublic) setEnvValue(servicesFile, 'JWT_PUBLIC_KEY', publicKey);
	}
	return true;
}

export interface AspirePorts {
	ui: number;
	grpc: number;
	http: number;
}

export function aspirePorts(): AspirePorts {
	const number = (name: string, fallback: number) => {
		const value = Number(process.env[name]);
		return Number.isFinite(value) && value > 0 ? value : fallback;
	};
	return {
		ui: number('APPHOST_ASPIRE_UI_PORT', 18888),
		grpc: number('APPHOST_ASPIRE_GRPC_PORT', 14317),
		http: number('APPHOST_ASPIRE_OTLP_HTTP_PORT', 14318),
	};
}

export const ASPIRE_CONTAINER = 'meowlish-aspire-dashboard';
export const ASPIRE_IMAGE = 'mcr.microsoft.com/aspire/dashboard:latest';

export function aspireContainerRunning(): boolean {
	const result = spawnSync(
		'docker',
		['inspect', '--format', '{{.State.Running}}', ASPIRE_CONTAINER],
		{
			cwd: ROOT,
			encoding: 'utf8',
		},
	);
	return result.status === 0 && result.stdout.trim() === 'true';
}

export function startAspireDashboard(): AspirePorts {
	const ports = aspirePorts();
	if (aspireContainerRunning()) {
		console.log(`Reusing Aspire dashboard container (http://127.0.0.1:${ports.ui})`);
		return ports;
	}

	spawnSync('docker', ['rm', '-f', ASPIRE_CONTAINER], { cwd: ROOT, stdio: 'ignore' });
	runChecked('docker', [
		'run',
		'--rm',
		'-d',
		'--name',
		ASPIRE_CONTAINER,
		'-p',
		`127.0.0.1:${ports.ui}:18888`,
		'-p',
		`127.0.0.1:${ports.grpc}:18889`,
		'-p',
		`127.0.0.1:${ports.http}:18890`,
		'-e',
		'ASPNETCORE_URLS=http://0.0.0.0:18888',
		'-e',
		'ASPIRE_DASHBOARD_OTLP_ENDPOINT_URL=http://0.0.0.0:18889',
		'-e',
		'ASPIRE_DASHBOARD_OTLP_HTTP_ENDPOINT_URL=http://0.0.0.0:18890',
		'-e',
		'ASPIRE_DASHBOARD_UNSECURED_ALLOW_ANONYMOUS=true',
		'-e',
		'ASPIRE_DASHBOARD_APPLICATION_NAME=Meowlish',
		'-e',
		'DASHBOARD__TELEMETRYLIMITS__MAXLOGCOUNT=100000',
		ASPIRE_IMAGE,
	]);
	return ports;
}

export function stopAspireDashboard(): void {
	spawnSync('docker', ['rm', '-f', ASPIRE_CONTAINER], { cwd: ROOT, stdio: 'inherit' });
}

export function aspireOtlpEnv(ports: AspirePorts = aspirePorts()): Record<string, string> {
	return {
		OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${ports.http}`,
	};
}
