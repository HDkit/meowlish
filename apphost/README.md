# AppHost

Small local-dev launcher/monitor for the Meowlish monorepo. It knows the service ports from the app `.env.example` files (and prefers real `.env` values when present), so it can start infra, run services through Nx, and show a live status page.

It is intentionally lightweight: no new runtime dependencies, just Node.js scripts.

## What it does

- lists every app service with its gRPC/HTTP port and health endpoint
- copies missing `.env` files from `.env.example` (`env:init`)
- checks for obvious blocking env problems like placeholder JWT keys (`env:check`)
- starts/stops the local infra stack from `docker/docker-compose.db.yaml` (`infra:*`)
- runs DB setup/seed via the repo's existing `pnpm db:setup` (`db:setup`)
- serves one app or all apps through Nx (`serve`)
- shows a live status/health dashboard (`monitor`)

## Quick start

From the repo root:

```sh
# 1) create missing env files
node apphost/apphost.mjs env:init

# 2) fill real values (required)
#    - apps/auth/.env:    JWT_PRIVATE_KEY (RSA private key)
#    - apps/gateway/.env: JWT_PUBLIC_KEY  (matching public key)
#    see README > "JWT / RSA Keys"

# 3) start infrastructure
node apphost/apphost.mjs infra:up

# 4) generate prisma clients, migrate, seed
node apphost/apphost.mjs db:setup

# 5) start services
node apphost/apphost.mjs serve gateway      # one service (foreground)
# or
node apphost/apphost.mjs serve all          # all services via nx run-many

# 6) in another terminal: status / monitor
node apphost/apphost.mjs status
node apphost/apphost.mjs monitor            # http://127.0.0.1:13370
```

## Commands

```sh
node apphost/apphost.mjs help
node apphost/apphost.mjs services
node apphost/apphost.mjs doctor
node apphost/apphost.mjs env:init
node apphost/apphost.mjs env:check
node apphost/apphost.mjs infra:up
node apphost/apphost.mjs infra:ps
node apphost/apphost.mjs infra:logs [service]
node apphost/apphost.mjs infra:down
node apphost/apphost.mjs db:setup [--no-seed|--reset]
node apphost/apphost.mjs serve <name|all>
node apphost/apphost.mjs serve:list
node apphost/apphost.mjs monitor
node apphost/apphost.mjs status
node apphost/apphost.mjs open
```

`serve` is foreground. For a real multi-process dev session, run one terminal per service (or use `serve all` for Nx-multiplexed output).

## Monitor

```sh
node apphost/apphost.mjs monitor
# or directly: node apphost/monitor.mjs
# open http://127.0.0.1:13370
```

Environment variables:

- `APPHOST_HOST` (default `127.0.0.1`)
- `APPHOST_PORT` (default `13370`)

The monitor polls each service's `/health/ready` endpoint (or the gateway/HTTP health port for live/notification) and checks infra TCP ports.

## Service map

| Service        | Kind      | Port  | Health                          |
| -------------- | --------- | ----- | ------------------------------- |
| gateway        | http      | 3000  | `:3000/health/ready`            |
| auth           | grpc      | 50051 | `:9101/health/ready`            |
| authorization  | grpc      | 50052 | `:9108/health/ready`            |
| exam           | grpc      | 50053 | `:9102/health/ready`            |
| achievement    | grpc      | 50054 | `:9103/health/ready`            |
| resource       | grpc      | 50055 | `:9104/health/ready`            |
| file-service   | grpc      | 50056 | `:9106/health/ready`            |
| live           | grpc+http | 50057 | `:1511/health/ready` (HTTP)     |
| notification   | grpc+http | 50060 | `:50061/health/ready` (HTTP)    |
| mock-ai-scorer | worker    | -     | `:9110/health/ready` (optional) |

Infra defaults (from `docker/.env.example`): Postgres 5433, Redis 6380, RabbitMQ 5672/15672, MinIO 9000/9001, Adminer 8090, RedisInsight 8002.

## Notes

- AppHost does not store or generate JWT keys. Auth signs RS256 tokens with `JWT_PRIVATE_KEY`; gateway verifies with `JWT_PUBLIC_KEY`.
- `env:check` reports placeholder/missing values; it is safe to run and does not print secret values.
- The monitor binds to `127.0.0.1` by default.
- For the Dockerized full stack (Envoy, observability, built images) use `docker/docker-compose.yaml` as documented in `docs/operations.md`; AppHost targets the local Nx dev workflow.
