#!/usr/bin/env node
import {
	ROOT,
	checkHttp,
	checkTcp,
	copyIfMissing,
	dockerComposeArgs,
	fmtStatus,
	p,
	pad,
	readEnvForService,
	readInfraEnv,
	run,
	serviceHealthPort,
	serviceHealthUrl,
	servicePort,
	spawnLogged,
	which,
} from './lib.mjs';
import { INFRA, SERVICES, SERVICE_BY_NAME } from './services.mjs';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
const cmd = args[0] || 'help';
const rest = args.slice(1);

function usage() {
	console.log(`Meowlish AppHost - local dev launcher & monitor

Usage:
  node apphost/apphost.mjs <command> [args]

Commands:
  status                 Show infra + app service ports and live health
  services               List known services
  env:init               Copy missing .env files from .env.example (apps + docker)
  env:check              Report missing/placeholder env values that block local startup
  infra:up               Start infra (Postgres, Redis, RabbitMQ, MinIO, Adminer)
  infra:down             Stop infra (keeps volumes)
  infra:ps               Show infra container status
  infra:logs [svc]       Tail infra logs
  db:setup [--no-seed]   Run pnpm db:setup through the repo script
  serve <name|all>       Run one service (nx serve <name>) or all via nx run-many
  serve:list             Print nx serve commands per service
  monitor                Start the live status dashboard (http://127.0.0.1:13370)
  open                   Print useful local URLs
  doctor                 Check toolchain + env files + docker availability
  help                   Show this help

Examples:
  node apphost/apphost.mjs env:init
  node apphost/apphost.mjs infra:up
  node apphost/apphost.mjs db:setup --no-seed
  node apphost/apphost.mjs serve auth
  node apphost/apphost.mjs serve all
  node apphost/apphost.mjs monitor
  node apphost/apphost.mjs status

Notes:
  - "serve" runs in the foreground (one service) or multiplexed by Nx (all).
  - AppHost reads ports/health from each app's .env.example, overridden by its .env.
  - It does NOT invent secrets: JWT/Google keys must be supplied in .env files.
`);
}

function loadDotEnvFile(file) {
	if (!existsSync(file)) return {};
	const out = {};
	for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
		const line = raw.trim();
		if (!line || line.startsWith('#')) continue;
		const eq = line.indexOf('=');
		if (eq === -1) continue;
		out[line.slice(0, eq).trim()] = line.slice(eq + 1);
	}
	return out;
}

function envCheck() {
	const problems = [];
	const warnings = [];

	// docker envs
	for (const f of ['docker/.env', 'docker/.env.services']) {
		if (!existsSync(p(f))) problems.push(`${f} missing (run: node apphost/apphost.mjs env:init)`);
	}

	// app envs
	for (const svc of SERVICES) {
		const envPath = p(svc.envFile);
		const exPath = p(svc.envExample);
		if (!existsSync(exPath)) {
			warnings.push(`${svc.name}: missing ${svc.envExample}`);
			continue;
		}
		if (!existsSync(envPath)) {
			problems.push(`${svc.name}: ${svc.envFile} missing (run env:init)`);
			continue;
		}
		const env = readEnvForService(svc);
		// placeholder checks
		for (const key of ['JWT_PRIVATE_KEY', 'JWT_PUBLIC_KEY']) {
			if (key in env) {
				const v = String(env[key] || '');
				if (!v || v.includes('...') || v.includes('-----BEGIN') === false) {
					// BEGIN might be present but truncated placeholder contains ...
					if (v.includes('...') || !v.trim()) {
						problems.push(`${svc.name}: ${key} looks like a placeholder`);
					}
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

	// jwt key pair consistency hint
	const auth = readEnvForService(SERVICE_BY_NAME.get('auth'));
	const gateway = readEnvForService(SERVICE_BY_NAME.get('gateway'));
	if (auth.__hasEnv && gateway.__hasEnv) {
		const priv = String(auth.JWT_PRIVATE_KEY || '');
		const pub = String(gateway.JWT_PUBLIC_KEY || '');
		if (priv.includes('...') || pub.includes('...')) {
			problems.push(
				'JWT keys: paste real RSA keys into apps/auth/.env and apps/gateway/.env (see README > JWT / RSA Keys)',
			);
		}
	}

	return { problems, warnings };
}

function cmdEnvInit() {
	const targets = [
		['docker/.env.example', 'docker/.env'],
		['docker/.env.services.example', 'docker/.env.services'],
		...SERVICES.map(s => [s.envExample, s.envFile]),
	];
	let created = 0;
	for (const [src, dest] of targets) {
		const srcP = p(src);
		const destP = p(dest);
		if (!existsSync(srcP)) {
			console.log(`skip  ${dest} (no example)`);
			continue;
		}
		const r = copyIfMissing(srcP, destP);
		if (r.created) {
			console.log(`create ${dest}`);
			created++;
		} else {
			console.log(`keep   ${dest}`);
		}
	}
	console.log(
		`\n${created} file(s) created. Review docker/.env.services and app .env files for JWT/Google secrets before serving.`,
	);
}

function cmdEnvCheck() {
	const { problems, warnings } = envCheck();
	if (warnings.length) {
		console.log('Warnings:');
		for (const w of warnings) console.log(`  - ${w}`);
	}
	if (problems.length) {
		console.log('Problems:');
		for (const pr of problems) console.log(`  - ${pr}`);
		console.log(`\n${problems.length} problem(s) found.`);
		process.exitCode = 1;
	} else {
		console.log(
			`OK: no blocking env problems detected${warnings.length ? ` (${warnings.length} warning(s))` : ''}.`,
		);
	}
}

async function cmdStatus() {
	console.log('== Infrastructure (docker/docker-compose.db.yaml) ==');
	const infraEnv = readInfraEnv();
	const infraRows = [];
	for (const s of INFRA.services) {
		// map known ports from docker/.env names
		let port = s.port;
		if (s.name === 'postgres') port = Number(infraEnv.POSTGRES_PORT || s.port);
		if (s.name === 'redis') port = Number(infraEnv.REDIS_PORT || s.port);
		if (s.name === 'rabbitmq') port = Number(infraEnv.RABBITMQ_PORT || s.port);
		if (s.name === 'minio') port = Number(infraEnv.MINIO_PORT || s.port);
		if (s.name === 'adminer') port = Number(infraEnv.ADMINER_PORT || s.port);
		const r = await checkTcp(s.host, port);
		infraRows.push({
			name: s.name,
			port,
			status: fmtStatus(r.ok),
			note: r.ok ? s.note : r.error || 'not reachable',
		});
	}
	printTable(infraRows, ['name', 'port', 'status', 'note']);

	console.log('\n== App services (from apps/*/.env(.example)) ==');
	const rows = [];
	for (const svc of SERVICES) {
		const env = readEnvForService(svc);
		const port = servicePort(svc);
		const healthPort = serviceHealthPort(svc);
		const healthUrl = serviceHealthUrl(svc);
		let status = 'n/a';
		let detail = '';
		if (healthUrl) {
			const r = await checkHttp(healthUrl);
			status =
				r.ok ? 'READY'
				: r.status ? `HTTP ${r.status}`
				: 'DOWN';
			detail =
				r.ok ? 'health ok' : (
					r.error || (r.body ? r.body.replace(/\s+/g, ' ').slice(0, 80) : 'not reachable')
				);
		} else {
			status = 'no health port';
		}
		rows.push({
			name: svc.name,
			kind: svc.kind,
			port: port ?? '-',
			health: healthPort ?? '-',
			status,
			env: env.__hasEnv ? '.env' : '.env.example',
			detail: svc.optional ? `(optional) ${detail}` : detail,
		});
	}
	printTable(rows, ['name', 'kind', 'port', 'health', 'status', 'env', 'detail']);

	console.log(
		'\nTip: run `node apphost/apphost.mjs infra:up` then `node apphost/apphost.mjs serve all`.',
	);
}

function printTable(rows, cols) {
	const widths = {};
	for (const c of cols) widths[c] = c.length;
	for (const r of rows)
		for (const c of cols) widths[c] = Math.max(widths[c], String(r[c] ?? '').length);
	console.log(cols.map(c => pad(c.toUpperCase(), widths[c])).join('  '));
	console.log(cols.map(c => '-'.repeat(widths[c])).join('  '));
	for (const r of rows) console.log(cols.map(c => pad(r[c] ?? '', widths[c])).join('  '));
}

function cmdServices() {
	printTable(
		SERVICES.map(s => ({
			name: s.name,
			kind: s.kind,
			workspace: s.workspace,
			port: s.defaultPort ?? '-',
			health: s.defaultHealthPort ?? s.defaultHttpPort ?? s.defaultPort ?? '-',
			optional: s.optional ? 'yes' : '',
			note: s.note || '',
		})),
		['name', 'kind', 'workspace', 'port', 'health', 'optional', 'note'],
	);
}

function ensureDocker() {
	if (!which('docker')) {
		console.error('docker not found in PATH. Install Docker to manage infra.');
		process.exit(1);
	}
}

function cmdInfra(action) {
	ensureDocker();
	const envFile = existsSync(p('docker/.env')) ? 'docker/.env' : 'docker/.env.example';
	if (!existsSync(p('docker/.env'))) {
		console.log(
			'note: docker/.env not found, using docker/.env.example (run env:init to create docker/.env)',
		);
	}
	if (action === 'up') {
		const r = spawnSync('docker', dockerComposeArgs(['up', '-d'], INFRA.composeFile, envFile), {
			cwd: ROOT,
			stdio: 'inherit',
		});
		process.exit(r.status ?? 1);
	}
	if (action === 'down') {
		const r = spawnSync('docker', dockerComposeArgs(['down'], INFRA.composeFile, envFile), {
			cwd: ROOT,
			stdio: 'inherit',
		});
		process.exit(r.status ?? 1);
	}
	if (action === 'ps') {
		const r = spawnSync('docker', dockerComposeArgs(['ps'], INFRA.composeFile, envFile), {
			cwd: ROOT,
			stdio: 'inherit',
		});
		process.exit(r.status ?? 1);
	}
	if (action === 'logs') {
		const svc = rest[1];
		const extra = svc ? [svc] : [];
		const r = spawnSync(
			'docker',
			dockerComposeArgs(['logs', '-f', '--tail=200', ...extra], INFRA.composeFile, envFile),
			{ cwd: ROOT, stdio: 'inherit' },
		);
		process.exit(r.status ?? 1);
	}
	console.error(`Unknown infra command: ${action}`);
	process.exit(1);
}

function cmdDbSetup() {
	const pass = rest.filter(a => a === '--no-seed' || a === '--reset');
	// ensure docker/.env is readable by script? db-setup.sh reads docker/.env itself.
	const r = spawnSync('pnpm', ['db:setup', ...pass], { cwd: ROOT, stdio: 'inherit' });
	process.exit(r.status ?? 1);
}

function cmdServe() {
	const target = rest[0];
	if (!target) {
		console.error('Usage: node apphost/apphost.mjs serve <name|all>');
		process.exit(2);
	}
	if (target === 'all') {
		// Nx run-many serve runs all projects that have serve target; that includes apps.
		const extra = rest.slice(1);
		console.log('Starting all services with: pnpm exec nx run-many -t serve');
		console.log('Stop with Ctrl+C. For per-service logs, run services in separate terminals.');
		const r = spawnSync('pnpm', ['exec', 'nx', 'run-many', '-t', 'serve', ...extra], {
			cwd: ROOT,
			stdio: 'inherit',
		});
		process.exit(r.status ?? 1);
	}
	const svc = SERVICE_BY_NAME.get(target);
	if (!svc) {
		console.error(
			`Unknown service "${target}". Known: ${SERVICES.map(s => s.name).join(', ')}, all`,
		);
		process.exit(2);
	}
	if (!existsSync(p(svc.envFile))) {
		console.error(`Missing ${svc.envFile}. Run: node apphost/apphost.mjs env:init`);
		process.exit(1);
	}
	console.log(`Starting ${svc.name} (${svc.workspace}) on port ${servicePort(svc) ?? 'n/a'}...`);
	const r = spawnSync('pnpm', ['exec', 'nx', 'serve', svc.workspace, ...rest.slice(1)], {
		cwd: ROOT,
		stdio: 'inherit',
	});
	process.exit(r.status ?? 1);
}

function cmdServeList() {
	for (const svc of SERVICES) {
		const marker = svc.optional ? ' (optional)' : '';
		console.log(`${pad(svc.name, 16)} pnpm exec nx serve ${svc.workspace}${marker}`);
	}
	console.log(`${pad('all', 16)} pnpm exec nx run-many -t serve`);
}

function cmdOpen() {
	const infraEnv = readInfraEnv();
	const gwPort = servicePort(SERVICE_BY_NAME.get('gateway')) || 3000;
	const lines = [
		['Gateway API', `http://localhost:${gwPort}/api/v1`],
		['API reference (Scalar)', `http://localhost:${gwPort}/reference`],
		['Gateway health', `http://localhost:${gwPort}/health/ready`],
		['RabbitMQ mgmt', `http://localhost:${infraEnv.RABBITMQ_MNGMNT_PORT || 15672}`],
		['MinIO console', `http://localhost:${infraEnv.MINIO_CONSOLE_PORT || 9001}`],
		['RedisInsight', `http://localhost:${infraEnv.REDIS_INSIGHT_PORT || 8002}`],
		['Adminer', `http://localhost:${infraEnv.ADMINER_PORT || 8090}`],
		[
			'Grafana (observability compose)',
			`http://localhost:${infraEnv.LGTM_GRAFANA_PORT || 3001}/dashboards`,
		],
	];
	printTable(
		lines.map(([name, url]) => ({ name, url })),
		['name', 'url'],
	);
}

function cmdDoctor() {
	const checks = [];
	const node = process.version;
	checks.push({ check: 'node', value: node, ok: true });
	for (const tool of ['pnpm', 'docker', 'nx']) {
		const path = which(tool);
		checks.push({ check: tool, value: path || 'NOT FOUND', ok: !!path });
	}
	// pnpm via corepack
	const corepack = which('corepack');
	checks.push({ check: 'corepack', value: corepack || 'NOT FOUND', ok: !!corepack });
	// env files
	for (const f of ['docker/.env', 'docker/.env.services']) {
		checks.push({
			check: f,
			value: existsSync(p(f)) ? 'present' : 'missing',
			ok: existsSync(p(f)),
		});
	}
	const missingAppEnvs = SERVICES.filter(s => !existsSync(p(s.envFile))).map(s => s.name);
	checks.push({
		check: 'app .env files',
		value:
			missingAppEnvs.length ?
				`missing: ${missingAppEnvs.join(', ')}`
			:	`all present (${SERVICES.length})`,
		ok: missingAppEnvs.length === 0,
	});
	printTable(checks, ['check', 'value', 'ok']);
	const { problems, warnings } = envCheck();
	if (warnings.length) {
		console.log('\nEnv warnings:');
		for (const w of warnings) console.log(`  - ${w}`);
	}
	if (problems.length) {
		console.log('\nEnv problems:');
		for (const pr of problems) console.log(`  - ${pr}`);
		process.exitCode = 1;
	} else {
		console.log('\nEnv: OK (no blocking problems).');
	}
}

async function main() {
	switch (cmd) {
		case 'help':
		case '--help':
		case '-h':
			usage();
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
		case 'monitor':
			run(process.execPath, [p('apphost', 'monitor.mjs')]);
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

main().catch(err => {
	console.error(err);
	process.exit(1);
});
