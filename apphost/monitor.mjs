#!/usr/bin/env node
import {
	checkHttp,
	checkTcp,
	p,
	readEnvForService,
	readInfraEnv,
	serviceHealthPort,
	serviceHealthUrl,
	servicePort,
} from './lib.mjs';
import { INFRA, SERVICES } from './services.mjs';
import http from 'node:http';

const port = Number(process.env.APPHOST_PORT || 13370);
const host = process.env.APPHOST_HOST || '127.0.0.1';

async function collect() {
	const infraEnv = readInfraEnv();
	const infra = [];
	for (const s of INFRA.services) {
		let p = s.port;
		if (s.name === 'postgres') p = Number(infraEnv.POSTGRES_PORT || s.port);
		if (s.name === 'redis') p = Number(infraEnv.REDIS_PORT || s.port);
		if (s.name === 'rabbitmq') p = Number(infraEnv.RABBITMQ_PORT || s.port);
		if (s.name === 'minio') p = Number(infraEnv.MINIO_PORT || s.port);
		if (s.name === 'adminer') p = Number(infraEnv.ADMINER_PORT || s.port);
		const r = await checkTcp(s.host, p, 700);
		infra.push({
			name: s.name,
			host: s.host,
			port: p,
			ok: r.ok,
			note: s.note,
			error: r.error || null,
		});
	}

	const services = [];
	for (const svc of SERVICES) {
		const env = readEnvForService(svc);
		const appPort = servicePort(svc);
		const healthPort = serviceHealthPort(svc);
		const healthUrl = serviceHealthUrl(svc);
		let health = { ok: false, status: null, error: 'no health url' };
		if (healthUrl) {
			const r = await checkHttp(healthUrl, 1200);
			health = {
				ok: r.ok,
				status: r.status ?? null,
				error: r.error ?? null,
				body: r.ok ? undefined : r.body,
			};
		}
		services.push({
			name: svc.name,
			kind: svc.kind,
			optional: !!svc.optional,
			port: appPort,
			healthPort,
			healthUrl,
			hasEnv: !!env.__hasEnv,
			ok: health.ok,
			status: health.status,
			error: health.error,
			note: svc.note || null,
		});
	}

	return {
		now: new Date().toISOString(),
		infra,
		services,
		summary: {
			infraUp: infra.filter(x => x.ok).length,
			infraTotal: infra.length,
			servicesReady: services.filter(x => x.ok).length,
			servicesTotal: services.length,
		},
	};
}

function html(data) {
	const row = (cells, tag = 'td') =>
		`<tr>${cells.map(c => `<${tag}>${escapeHtml(String(c ?? ''))}</${tag}>`).join('')}</tr>`;
	const badge = ok => `<span class="badge ${ok ? 'up' : 'down'}">${ok ? 'UP' : 'DOWN'}</span>`;
	const svcRows = data.services
		.map(
			s => `<tr>
      <td>${escapeHtml(s.name)}${s.optional ? ' <span class="muted">(optional)</span>' : ''}</td>
      <td>${escapeHtml(s.kind)}</td>
      <td>${s.port ?? '-'}</td>
      <td>${s.healthPort ?? '-'}</td>
      <td>${badge(s.ok)}</td>
      <td>${s.status ?? '-'}</td>
      <td class="muted">${escapeHtml(s.hasEnv ? '.env' : '.env.example')}</td>
      <td class="muted">${escapeHtml(s.error || s.note || (s.ok ? 'ready' : ''))}</td>
    </tr>`,
		)
		.join('');
	const infraRows = data.infra
		.map(
			s => `<tr>
      <td>${escapeHtml(s.name)}</td>
      <td>${s.port ?? '-'}</td>
      <td>${badge(s.ok)}</td>
      <td class="muted">${escapeHtml(s.error || s.note || '')}</td>
    </tr>`,
		)
		.join('');
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>Meowlish AppHost</title>
<style>
  :root { --bg:#f6f7f4; --card:#fff; --ink:#1c2b24; --muted:#62706a; --line:#dbe3dd; --up:#1f8a5b; --down:#c84b3a; --accent:#2f6f57; }
  body { margin:0; font:14px/1.45 ui-sans-serif, system-ui, -apple-system, sans-serif; color:var(--ink); background:linear-gradient(180deg,#eef4ef,#f8f8f5); }
  .wrap { max-width:1200px; margin:0 auto; padding:24px; }
  h1 { margin:0 0 4px; font-size:28px; letter-spacing:-.02em; }
  .sub { color:var(--muted); margin-bottom:20px; }
  .cards { display:grid; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); gap:12px; margin:16px 0 24px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:14px 16px; }
  .card .k { color:var(--muted); font-size:12px; text-transform:uppercase; letter-spacing:.05em; }
  .card .v { font-size:28px; font-weight:700; margin-top:4px; }
  .panel { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:16px; margin-bottom:16px; overflow:auto; }
  h2 { margin:0 0 12px; font-size:16px; }
  table { width:100%; border-collapse:collapse; font-size:13px; }
  th, td { text-align:left; padding:8px 10px; border-bottom:1px solid var(--line); vertical-align:top; }
  th { color:var(--muted); font-weight:600; font-size:12px; }
  .badge { display:inline-block; padding:2px 8px; border-radius:999px; font-size:11px; font-weight:700; color:#fff; }
  .up { background:var(--up); } .down { background:var(--down); }
  .muted { color:var(--muted); }
  .bar { display:flex; gap:10px; align-items:center; margin:10px 0 0; color:var(--muted); font-size:12px; }
  button { background:var(--accent); color:#fff; border:0; padding:8px 12px; border-radius:8px; cursor:pointer; font:inherit; }
  code { background:#eef2ee; padding:1px 5px; border-radius:4px; }
  a { color:var(--accent); }
</style>
</head>
<body>
<div class="wrap">
  <h1>Meowlish AppHost</h1>
  <div class="sub">Local dev status. Reads ports from <code>apps/*/.env</code> (falls back to <code>.env.example</code>). Auto-refreshes every 5s.</div>
  <div class="cards">
    <div class="card"><div class="k">Infra up</div><div class="v">${data.summary.infraUp} / ${data.summary.infraTotal}</div></div>
    <div class="card"><div class="k">Services ready</div><div class="v">${data.summary.servicesReady} / ${data.summary.servicesTotal}</div></div>
    <div class="card"><div class="k">Updated</div><div class="v" style="font-size:16px;margin-top:10px">${escapeHtml(data.now.replace('T', ' ').replace('Z', ' UTC'))}</div></div>
  </div>
  <div class="panel">
    <h2>Infrastructure</h2>
    <table><thead><tr><th>Name</th><th>Port</th><th>Status</th><th>Note</th></tr></thead><tbody>${infraRows}</tbody></table>
  </div>
  <div class="panel">
    <h2>App services</h2>
    <table><thead><tr><th>Name</th><th>Kind</th><th>Port</th><th>Health port</th><th>Ready</th><th>HTTP</th><th>Env</th><th>Detail</th></tr></thead><tbody>${svcRows}</tbody></table>
  </div>
  <div class="panel">
    <h2>Quick actions</h2>
    <div class="muted">
      Start infra: <code>node apphost/apphost.mjs infra:up</code> &nbsp;|&nbsp;
      Init env files: <code>node apphost/apphost.mjs env:init</code> &nbsp;|&nbsp;
      DB setup: <code>node apphost/apphost.mjs db:setup</code> &nbsp;|&nbsp;
      Serve all: <code>node apphost/apphost.mjs serve all</code>
    </div>
    <div class="bar"><button onclick="location.reload()">Refresh now</button><span>JSON: <a href="/api/status">/api/status</a></span><span>Gateway: <a href="http://localhost:${servicePortFallback('gateway', 3000)}/reference" target="_blank">/reference</a></span></div>
  </div>
</div>
<script>setTimeout(()=>location.reload(), 5000)</script>
</body>
</html>`;
}

function servicePortFallback(name, fallback) {
	const s = SERVICES.find(x => x.name === name);
	return s ? (servicePort(s) ?? fallback) : fallback;
}

function escapeHtml(s) {
	return s.replace(
		/[&<>"']/g,
		c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
	);
}

const server = http.createServer(async (req, res) => {
	try {
		const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
		if (url.pathname === '/api/status') {
			const data = await collect();
			res.writeHead(200, {
				'content-type': 'application/json; charset=utf-8',
				'cache-control': 'no-store',
			});
			res.end(JSON.stringify(data, null, 2));
			return;
		}
		if (url.pathname === '/' || url.pathname === '/index.html') {
			const data = await collect();
			res.writeHead(200, {
				'content-type': 'text/html; charset=utf-8',
				'cache-control': 'no-store',
			});
			res.end(html(data));
			return;
		}
		res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
		res.end('Not found');
	} catch (err) {
		res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
		res.end(JSON.stringify({ error: String(err) }));
	}
});

server.listen(port, host, () => {
	console.log(`Meowlish AppHost monitor: http://${host}:${port}`);
	console.log(`JSON status: http://${host}:${port}/api/status`);
});
