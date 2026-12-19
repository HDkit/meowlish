#!/usr/bin/env node
import {
	ASPIRE_CONTAINER,
	type AspirePorts,
	aspireContainerRunning,
	aspireOtlpEnv,
	aspirePorts,
	checkHttp,
	checkTcp,
	copyIfMissing,
	dockerComposeArgs,
	ensureDevJwtKeys,
	fmtStatus,
	infraEndpoints,
	isPlaceholderPem,
	p,
	pad,
	readEnvForService,
	readInfraEnv,
	run,
	runChecked,
	serviceHealthPort,
	serviceHealthUrl,
	servicePort,
	spawnLogged,
	startAspireDashboard,
	stopAspireDashboard,
	waitFor,
	which,
} from './lib.mts';
import { INFRA, SERVICES, SERVICE_BY_NAME } from './services.mts';
import { type ChildProcess, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const args = process.argv.slice(2);
const cmd = args[0] || 'help';
const rest = args.slice(1);

function usage(): void {
	console.log(`Meowlish AppHost - local dev launcher & monitor

Usage:
  pnpm apphost <command> [args]
  pnpm dev                       # everything: env + infra + DB + apps + Aspire dashboard

Commands:
  dev [--no-seed] [--no-apps]    One-command local stack; Ctrl+C stops app services
      [--no-infra] [--no-dashboard]
      [--no-mock-ai] [--skip-db] [--skip-env]
  status                         Show infra + app service ports and live health
  services                       List known services
  env:init                       Copy missing .env files from .env.example (apps + docker)
  env:check                      Report missing/placeholder env values that block startup
  infra:up                       Start infra (Postgres, Redis, RabbitMQ, MinIO, Adminer)
  infra:down                     Stop infra (keeps volumes)
  infra:ps                       Show infra container status
  infra:logs [svc]               Tail infra logs
  db:setup [--no-seed]           Run pnpm db:setup through the repo script
  serve <name|all>               Run one service (nx serve <name>) or all via nx run-many
  serve:list                     Print nx serve commands per service
  aspire:up                      Start standalone Aspire dashboard
  aspire:down                    Stop standalone Aspire dashboard
  aspire:logs                    Tail Aspire dashboard logs
  open                           Print useful local URLs
  doctor                         Check toolchain + env files + docker availability
  help                           Show this help

Examples:
  pnpm dev
  pnpm apphost dev --no-seed
  pnpm apphost status
  pnpm apphost serve auth
  pnpm apphost aspire:up

Notes:
  - "dev" generates a throwaway local RSA key pair if JWT env values are placeholders.
  - Telemetry is sent to the Aspire dashboard over OTLP/HTTP (default http://127.0.0.1:14318).
  - AppHost reads ports/health from each app's .env.example, overridden by its .env.
`);
}

function envCheck(): { problems: string[]; warnings: string[] } {
	const problems: string[] = [];
	const warnings: string[] = [];

	for (const file of ['docker/.env', 'docker/.env.services']) {
		if (!existsSync(p(file))) problems.push(`${file} missing (run: pnpm apphost env:init)`);
	}

	for (const svc of SERVICES) {
		const envPath = p(svc.envFile);
		const examplePath = p(svc.envExample);
		if (!existsSync(examplePath)) {
			warnings.push(`${svc.name}: missing ${svc.envExample}`);
			continue;
		}
		if (!existsSync(envPath)) {
			problems.push(`${svc.name}: ${svc.envFile} missing (run: pnpm apphost env:init)`);
			continue;
		}

		const env = readEnvForService(svc);
		for (const key of ['JWT_PRIVATE_KEY', 'JWT_PUBLIC_KEY']) {
			if (key in env) {
				const kind = key === 'JWT_PRIVATE_KEY' ? 'private' : 'public';
				if (isPlaceholderPem(env[key], kind)) {
					problems.push(
						`${svc.name}: ${key} is a placeholder (pnpm dev can generate a local dev pair)`,
					);
				}
			}
		}
		for (const key of ['GOOGLE_OA2_CLIENT_ID', 'GOOGLE_OA2_CLIENT_SECRET']) {
			if (key in env && String(env[key] || '').trim() === 'change-me') {
				warnings.push(`${svc.name}: ${key} is "change-me" (only needed for real Google OAuth)`);
			}
		}
		if ('CURSOR_SECRET' in env && !String(env.CURSOR_SECRET || '').trim()) {
			warnings.push(
				`${svc.name}: CURSOR_SECRET is empty (cursors break on restart; ok for local dev)`,
			);
		}
	}

	return { problems, warnings };
}

function gatewayPort(): number {
	const gateway = SERVICE_BY_NAME.get('gateway');
	return (gateway && servicePort(gateway)) || 3000;
}

function cmdEnvInit(): void {
	const targets: Array<[string, string]> = [
		['docker/.env.example', 'docker/.env'],
		['docker/.env.services.example', 'docker/.env.services'],
		...SERVICES.map(service => [service.envExample, service.envFile] as [string, string]),
	];
	let created = 0;
	for (const [src, dest] of targets) {
		if (!existsSync(p(src))) {
			console.log(`skip  ${dest} (no example)`);
			continue;
		}
		const result = copyIfMissing(p(src), p(dest));
		console.log(`${result.created ? 'create' : 'keep  '} ${dest}`);
		if (result.created) created += 1;
	}
	console.log(`\n${created} file(s) created.`);
}

function cmdEnvCheck(): void {
	const { problems, warnings } = envCheck();
	if (warnings.length) {
		console.log('Warnings:');
		for (const warning of warnings) console.log(`  - ${warning}`);
	}
	if (problems.length) {
		console.log('Problems:');
		for (const problem of problems) console.log(`  - ${problem}`);
		console.log(`\n${problems.length} problem(s) found.`);
		process.exitCode = 1;
	} else {
		console.log(
			`OK: no blocking env problems detected${warnings.length ? ` (${warnings.length} warning(s))` : ''}.`,
		);
	}
}

function printTable(rows: Array<Record<string, unknown>>, cols: string[]): void {
	const widths: Record<string, number> = {};
	for (const col of cols) widths[col] = col.length;
	for (const row of rows) {
		for (const col of cols) widths[col] = Math.max(widths[col], String(row[col] ?? '').length);
	}
	console.log(cols.map(col => pad(col.toUpperCase(), widths[col])).join('  '));
	console.log(cols.map(col => '-'.repeat(widths[col])).join('  '));
	for (const row of rows) console.log(cols.map(col => pad(row[col] ?? '', widths[col])).join('  '));
}

async function cmdStatus(): Promise<void> {
	console.log('== Infrastructure (docker/docker-compose.db.yaml) ==');
	const infraRows: Array<Record<string, unknown>> = [];
	for (const service of infraEndpoints()) {
		const result = await checkTcp(service.host, service.port);
		infraRows.push({
			name: service.name,
			port: service.port,
			status: fmtStatus(result.ok),
			note: result.ok ? service.note : result.error || 'not reachable',
		});
	}
	printTable(infraRows, ['name', 'port', 'status', 'note']);

	const ports = aspirePorts();
	const aspire = await checkTcp('127.0.0.1', ports.ui, 500);
	console.log(
		`\nAspire dashboard: ${fmtStatus(aspire.ok)} http://127.0.0.1:${ports.ui} (OTLP/HTTP ${ports.http})`,
	);

	console.log('\n== App services (from apps/*/.env(.example)) ==');
	const rows: Array<Record<string, unknown>> = [];
	for (const svc of SERVICES) {
		const env = readEnvForService(svc);
		const healthUrl = serviceHealthUrl(svc);
		let status = 'n/a';
		let detail = '';
		if (healthUrl) {
			const result = await checkHttp(healthUrl);
			status =
				result.ok ? 'READY'
				: result.status ? `HTTP ${result.status}`
				: 'DOWN';
			detail =
				result.ok ? 'health ok' : (
					result.error || (result.body ? result.body.replace(/\s+/g, ' ').slice(0, 80) : '')
				);
		}
		rows.push({
			name: svc.name,
			kind: svc.kind,
			port: servicePort(svc) ?? '-',
			health: serviceHealthPort(svc) ?? '-',
			status,
			env: env.__hasEnv ? '.env' : '.env.example',
			detail: svc.optional ? `(optional) ${detail}` : detail,
		});
	}
	printTable(rows, ['name', 'kind', 'port', 'health', 'status', 'env', 'detail']);

	console.log('\nTip: run `pnpm dev` for the whole local stack.');
}

function cmdServices(): void {
	const rows: Array<Record<string, unknown>> = SERVICES.map(svc => ({
		name: svc.name,
		kind: svc.kind,
		workspace: svc.workspace,
		port: svc.defaultPort ?? '-',
		health: svc.defaultHealthPort ?? svc.defaultHttpPort ?? svc.defaultPort ?? '-',
		optional: svc.optional ? 'yes' : '',
		note: svc.note || '',
	}));
	printTable(rows, ['name', 'kind', 'workspace', 'port', 'health', 'optional', 'note']);
}

function ensureDocker(): void {
	if (!which('docker')) {
		console.error('docker not found in PATH. Install Docker to manage infra and the dashboard.');
		process.exit(1);
	}
}

function composeEnvFile(): string {
	return existsSync(p('docker/.env')) ? 'docker/.env' : 'docker/.env.example';
}

function cmdInfra(action: string): void {
	ensureDocker();
	const envFile = composeEnvFile();
	if (!existsSync(p('docker/.env'))) {
		console.log('note: docker/.env not found, using docker/.env.example (run env:init)');
	}
	if (action === 'up') {
		runChecked('docker', dockerComposeArgs(['up', '-d'], INFRA.composeFile, envFile));
		return;
	}
	if (action === 'down') {
		runChecked('docker', dockerComposeArgs(['down'], INFRA.composeFile, envFile));
		return;
	}
	if (action === 'ps') {
		run('docker', dockerComposeArgs(['ps'], INFRA.composeFile, envFile));
		return;
	}
	if (action === 'logs') {
		const service = rest[1];
		run(
			'docker',
			dockerComposeArgs(
				['logs', '-f', '--tail=200', ...(service ? [service] : [])],
				INFRA.composeFile,
				envFile,
			),
		);
		return;
	}
	console.error(`Unknown infra command: ${action}`);
	process.exit(1);
}

function cmdDbSetup(): void {
	const flags = rest.filter(flag => flag === '--no-seed' || flag === '--reset');
	runChecked('pnpm', ['db:setup', ...flags]);
}

interface DevOptions {
	seed: boolean;
	apps: boolean;
	infra: boolean;
	dashboard: boolean;
	mockAi: boolean;
	skipDb: boolean;
	skipEnv: boolean;
}

function parseDevOptions(): DevOptions {
	const flags = new Set(rest);
	return {
		seed: !flags.has('--no-seed'),
		apps: !flags.has('--no-apps'),
		infra: !flags.has('--no-infra'),
		dashboard: !flags.has('--no-dashboard'),
		mockAi: !flags.has('--no-mock-ai'),
		skipDb: flags.has('--skip-db'),
		skipEnv: flags.has('--skip-env'),
	};
}

async function waitForInfra(): Promise<void> {
	const ready = await waitFor(
		async () => {
			const results = await Promise.all(
				infraEndpoints().map(service => checkTcp(service.host, service.port, 500)),
			);
			return results.every(result => result.ok);
		},
		30_000,
		500,
	);
	if (!ready)
		console.warn('!! Some infra ports are not ready yet; services may log connection errors.');
}

async function cmdDev(): Promise<void> {
	const options = parseDevOptions();
	console.log('== Meowlish dev stack ==');

	if (!options.skipEnv) {
		cmdEnvInit();
		if (ensureDevJwtKeys()) {
			console.log('Generated a local-only dev RSA pair (auth private, gateway/live public).');
		}
	}
	const { problems } = envCheck();
	if (problems.length) {
		console.error('\nCannot start; fix these env problems:');
		for (const problem of problems) console.error(`  - ${problem}`);
		process.exitCode = 1;
		return;
	}
	ensureDocker();

	if (options.infra) {
		console.log('\n== Starting infrastructure ==');
		runChecked('docker', dockerComposeArgs(['up', '-d'], INFRA.composeFile, composeEnvFile()));
		await waitForInfra();
	}

	if (!options.skipDb) {
		console.log('\n== Prisma generate + migrate + seed ==');
		runChecked('pnpm', ['db:setup', ...(options.seed ? [] : ['--no-seed'])]);
	}

	let ports: AspirePorts | undefined;
	if (options.dashboard) {
		console.log('\n== Starting Aspire dashboard ==');
		ports = startAspireDashboard();
		const ready = await waitFor(
			async () => (await checkTcp('127.0.0.1', ports!.ui, 500)).ok,
			20_000,
			500,
		);
		console.log(
			ready ?
				`Aspire dashboard: http://127.0.0.1:${ports.ui}`
			:	`!! Aspire dashboard did not answer on http://127.0.0.1:${ports.ui}; check: docker logs ${'meowlish-aspire-dashboard'}`,
		);
		console.log(`OTLP/HTTP for apps: http://127.0.0.1:${ports.http}`);
	}

	if (!options.apps) {
		console.log('\nDev stack prepared (no apps started).');
		return;
	}

	console.log('\n== Starting app services with Nx ==');
	const env = ports ? aspireOtlpEnv(ports) : {};
	const targets = SERVICES.filter(service => options.mockAi || !service.optional);
	const children: ChildProcess[] = [];
	let stopping = false;
	let resolveStop: (() => void) | null = null;

	const stop = () => {
		if (stopping) return;
		stopping = true;
		console.log('\nStopping app services (infra and Aspire dashboard stay up)...');
		for (const child of children) {
			if (!child.pid) continue;
			try {
				process.kill(-child.pid, 'SIGTERM');
			} catch {
				child.kill('SIGTERM');
			}
		}
		resolveStop?.();
	};
	process.on('SIGINT', stop);
	process.on('SIGTERM', stop);

	for (const svc of targets) {
		const port = servicePort(svc);
		console.log(`  ${svc.name} (${svc.workspace}${port ? `:${port}` : ''})`);
		const child = spawnLogged('pnpm', ['exec', 'nx', 'serve', svc.workspace], {
			env,
			detached: true,
		});
		children.push(child);
		child.on('exit', (code, signal) => {
			if (!stopping && code !== 0 && signal !== 'SIGTERM') {
				console.error(`!! ${svc.name} exited (${code ?? signal}); stopping the dev stack.`);
				stop();
			}
		});
	}

	console.log(
		`\nAll services starting. Press Ctrl+C to stop.\n` +
			`Gateway: http://localhost:${gatewayPort()}\n` +
			`API docs: http://localhost:${gatewayPort()}/reference`,
	);

	await new Promise<void>(resolvePromise => {
		resolveStop = resolvePromise;
	});
}

function cmdServe(): void {
	const target = rest[0];
	if (!target) {
		console.error('Usage: pnpm apphost serve <name|all>');
		process.exit(2);
	}
	const env = aspireContainerRunning() ? aspireOtlpEnv() : {};
	if (target === 'all') {
		console.log('Starting all services with: pnpm exec nx run-many -t serve');
		run('pnpm', ['exec', 'nx', 'run-many', '-t', 'serve', ...rest.slice(1)], { env });
		return;
	}
	const svc = SERVICE_BY_NAME.get(target);
	if (!svc) {
		console.error(
			`Unknown service "${target}". Known: ${SERVICES.map(s => s.name).join(', ')}, all`,
		);
		process.exit(2);
	}
	if (!existsSync(p(svc.envFile))) {
		console.error(`Missing ${svc.envFile}. Run: pnpm apphost env:init`);
		process.exit(1);
	}
	console.log(`Starting ${svc.name} (${svc.workspace}) on port ${servicePort(svc) ?? 'n/a'}...`);
	run('pnpm', ['exec', 'nx', 'serve', svc.workspace, ...rest.slice(1)], { env });
}

function cmdServeList(): void {
	for (const svc of SERVICES) {
		const marker = svc.optional ? ' (optional)' : '';
		console.log(`${pad(svc.name, 16)} pnpm exec nx serve ${svc.workspace}${marker}`);
	}
	console.log(`${pad('all', 16)} pnpm exec nx run-many -t serve`);
}

async function cmdAspire(action: string): Promise<void> {
	ensureDocker();
	if (action === 'up') {
		const ports = startAspireDashboard();
		const ready = await waitFor(
			async () => (await checkTcp('127.0.0.1', ports.ui, 500)).ok,
			20_000,
			500,
		);
		console.log(
			ready ?
				`Aspire dashboard: http://127.0.0.1:${ports.ui}`
			:	'Aspire dashboard did not answer; run: pnpm apphost aspire:logs',
		);
		return;
	}
	if (action === 'down') {
		stopAspireDashboard();
		return;
	}
	if (action === 'logs') {
		spawnSync('docker', ['logs', '-f', ASPIRE_CONTAINER], { stdio: 'inherit' });
		return;
	}
	console.error(`Unknown aspire command: ${action}`);
	process.exit(1);
}

function cmdOpen(): void {
	const infra = readInfraEnv();
	const ports = aspirePorts();
	const gateway = gatewayPort();
	const rows = [
		{ name: 'AppHost dev', url: 'pnpm dev' },
		{ name: 'Aspire dashboard', url: `http://localhost:${ports.ui}` },
		{ name: 'Gateway API', url: `http://localhost:${gateway}/api/v1` },
		{ name: 'API reference (Scalar)', url: `http://localhost:${gateway}/reference` },
		{ name: 'Gateway health', url: `http://localhost:${gateway}/health/ready` },
		{ name: 'RabbitMQ mgmt', url: `http://localhost:${infra.RABBITMQ_MNGMNT_PORT || 15672}` },
		{ name: 'MinIO console', url: `http://localhost:${infra.MINIO_CONSOLE_PORT || 9001}` },
		{ name: 'RedisInsight', url: `http://localhost:${infra.REDIS_INSIGHT_PORT || 8002}` },
		{ name: 'Adminer', url: `http://localhost:${infra.ADMINER_PORT || 8090}` },
	];
	printTable(rows, ['name', 'url']);
}

function cmdDoctor(): void {
	const checks: Array<Record<string, unknown>> = [
		{ check: 'node', value: process.version, ok: true },
	];
	for (const tool of ['pnpm', 'docker', 'nx']) {
		const path = which(tool);
		checks.push({ check: tool, value: path || 'NOT FOUND', ok: !!path });
	}
	const corepack = which('corepack');
	checks.push({ check: 'corepack', value: corepack || 'NOT FOUND', ok: !!corepack });
	for (const file of ['docker/.env', 'docker/.env.services']) {
		checks.push({
			check: file,
			value: existsSync(p(file)) ? 'present' : 'missing',
			ok: existsSync(p(file)),
		});
	}
	const missing = SERVICES.filter(svc => !existsSync(p(svc.envFile))).map(svc => svc.name);
	checks.push({
		check: 'app .env files',
		value: missing.length ? `missing: ${missing.join(', ')}` : `all present (${SERVICES.length})`,
		ok: missing.length === 0,
	});
	printTable(checks, ['check', 'value', 'ok']);

	const { problems, warnings } = envCheck();
	if (warnings.length) {
		console.log('\nEnv warnings:');
		for (const warning of warnings) console.log(`  - ${warning}`);
	}
	if (problems.length) {
		console.log('\nEnv problems:');
		for (const problem of problems) console.log(`  - ${problem}`);
		process.exitCode = 1;
	} else {
		console.log('\nEnv: OK (no blocking problems).');
	}
}

async function main(): Promise<void> {
	switch (cmd) {
		case 'help':
		case '--help':
		case '-h':
			usage();
			return;
		case 'dev':
			await cmdDev();
			return;
		case 'status':
			await cmdStatus();
			return;
		case 'services':
			cmdServices();
			return;
		case 'env:init':
			cmdEnvInit();
			return;
		case 'env:check':
			cmdEnvCheck();
			return;
		case 'infra:up':
			cmdInfra('up');
			return;
		case 'infra:down':
			cmdInfra('down');
			return;
		case 'infra:ps':
			cmdInfra('ps');
			return;
		case 'infra:logs':
			cmdInfra('logs');
			return;
		case 'db:setup':
			cmdDbSetup();
			return;
		case 'serve':
			cmdServe();
			return;
		case 'serve:list':
			cmdServeList();
			return;
		case 'aspire:up':
			await cmdAspire('up');
			return;
		case 'aspire:down':
			await cmdAspire('down');
			return;
		case 'aspire:logs':
			await cmdAspire('logs');
			return;
		case 'open':
			cmdOpen();
			return;
		case 'doctor':
			cmdDoctor();
			return;
		default:
			console.error(`Unknown command: ${cmd}`);
			usage();
			process.exit(2);
	}
}

main().catch((err: unknown) => {
	console.error(err);
	process.exit(1);
});
