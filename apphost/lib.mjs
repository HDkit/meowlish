import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { createConnection } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');

export function p(...parts) {
	return resolve(ROOT, ...parts);
}

export function readEnvFile(file) {
	const out = {};
	if (!existsSync(file)) return out;
	const text = readFileSync(file, 'utf8');
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim();
		if (!line || line.startsWith('#')) continue;
		const eq = line.indexOf('=');
		if (eq === -1) continue;
		const key = line.slice(0, eq).trim();
		let value = line.slice(eq + 1);
		// strip surrounding quotes (simple .env handling)
		if (
			(value.startsWith('"') && value.endsWith('"')) ||
			(value.startsWith("'") && value.endsWith("'"))
		) {
			value = value.slice(1, -1);
		}
		out[key] = value;
	}
	return out;
}

export function readEnvForService(svc) {
	// prefer real .env, fall back to example
	const env = readEnvFile(p(svc.envFile));
	const example = readEnvFile(p(svc.envExample));
	return { ...example, ...env, __hasEnv: existsSync(p(svc.envFile)) };
}

export function servicePort(svc) {
	const env = readEnvForService(svc);
	if (svc.portEnv && env[svc.portEnv]) {
		const n = Number(env[svc.portEnv]);
		if (Number.isFinite(n) && n > 0) return n;
	}
	return svc.defaultPort;
}

export function serviceHealthPort(svc) {
	const env = readEnvForService(svc);
	if (svc.kind === 'http') return servicePort(svc);
	if (svc.httpPortEnv && env[svc.httpPortEnv]) {
		const n = Number(env[svc.httpPortEnv]);
		if (Number.isFinite(n) && n > 0) return n;
	}
	if (svc.defaultHttpPort) return svc.defaultHttpPort;
	if (svc.healthPortEnv && env[svc.healthPortEnv]) {
		const n = Number(env[svc.healthPortEnv]);
		if (Number.isFinite(n) && n > 0) return n;
	}
	return svc.defaultHealthPort;
}

export function serviceHealthUrl(svc) {
	const port = serviceHealthPort(svc);
	if (!port) return null;
	return `http://127.0.0.1:${port}${svc.healthPath || '/health/ready'}`;
}

export function checkTcp(host, port, timeoutMs = 800) {
	return new Promise(resolvePromise => {
		const socket = createConnection({ host, port });
		let done = false;
		const finish = result => {
			if (done) return;
			done = true;
			try {
				socket.destroy();
			} catch {}
			resolvePromise(result);
		};
		socket.setTimeout(timeoutMs);
		socket.on('connect', () => finish({ ok: true }));
		socket.on('timeout', () => finish({ ok: false, error: 'timeout' }));
		socket.on('error', err => finish({ ok: false, error: err.code || err.message }));
	});
}

export function checkHttp(url, timeoutMs = 1500) {
	return new Promise(resolvePromise => {
		const req = http.get(url, res => {
			const chunks = [];
			res.on('data', c => chunks.push(c));
			res.on('end', () => {
				const body = Buffer.concat(chunks).toString('utf8').slice(0, 300);
				resolvePromise({
					ok: res.statusCode >= 200 && res.statusCode < 300,
					status: res.statusCode,
					body,
				});
			});
		});
		req.setTimeout(timeoutMs, () => {
			req.destroy(new Error('timeout'));
		});
		req.on('error', err => resolvePromise({ ok: false, error: err.message }));
	});
}

export function fmtStatus(ok) {
	return ok ? 'UP' : 'DOWN';
}

export function pad(s, n) {
	s = String(s ?? '');
	return s.length >= n ? s : s + ' '.repeat(n - s.length);
}

export function run(cmd, args, opts = {}) {
	const res = spawnSync(cmd, args, {
		cwd: ROOT,
		stdio: 'inherit',
		env: { ...process.env, ...(opts.env || {}) },
		...opts,
	});
	return res.status ?? 1;
}

export function spawnLogged(cmd, args, opts = {}) {
	const child = spawn(cmd, args, {
		cwd: ROOT,
		stdio: 'inherit',
		env: { ...process.env, ...(opts.env || {}) },
		...opts,
	});
	return child;
}

export function dockerComposeArgs(
	args,
	composeFile = 'docker/docker-compose.db.yaml',
	envFile = 'docker/.env',
) {
	const base = ['compose', '-f', composeFile];
	if (existsSync(p(envFile))) base.push('--env-file', envFile);
	return [...base, ...args];
}

export function which(cmd) {
	const res = spawnSync('sh', ['-lc', `command -v ${cmd}`], { cwd: ROOT, encoding: 'utf8' });
	return res.status === 0 ? res.stdout.trim() : null;
}

export function readInfraEnv() {
	return { ...readEnvFile(p('docker/.env.example')), ...readEnvFile(p('docker/.env')) };
}

export function copyIfMissing(src, dest) {
	if (existsSync(dest)) return { dest, created: false };
	copyFileSync(src, dest);
	return { dest, created: true };
}
