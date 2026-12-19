# AppHost

One-command local dev stack for the Meowlish monorepo. It is written in TypeScript (`.mts`, run with the repo's pinned `tsx`) and knows each app's ports/health endpoints from its `.env.example`, overridden by its real `.env`.

`pnpm dev` brings up everything:

1. copies missing `.env` files from `.env.example`
2. generates a throwaway local RSA pair if JWT env values are still placeholders
3. starts Postgres, Redis, RabbitMQ and MinIO (`docker/docker-compose.db.yaml`)
4. runs Prisma generate + migrations + seed (`pnpm db:setup`)
5. starts the standalone **.NET Aspire dashboard** with OTLP on `14317` (gRPC) / `14318` (HTTP) to avoid clashing with the LGTM stack
6. starts every Nx app service (including the dev-only mock AI scorer), pointing telemetry at the dashboard

Press `Ctrl+C` to stop the app services. Infrastructure and the dashboard stay running so you can keep inspecting telemetry; stop them with `pnpm apphost infra:down` and `pnpm apphost aspire:down`.

## Quick start

From the repository root:

```sh
pnpm install
pnpm dev
```

Then open:

| What                 | URL                                  |
| -------------------- | ------------------------------------ |
| Aspire dashboard     | <http://localhost:18888>             |
| Gateway API          | <http://localhost:3000/api/v1>       |
| Scalar API reference | <http://localhost:3000/reference>    |
| Gateway health       | <http://localhost:3000/health/ready> |
| RabbitMQ management  | <http://localhost:15672>             |
| MinIO console        | <http://localhost:9001>              |
| RedisInsight         | <http://localhost:8002>              |
| Adminer              | <http://localhost:8090>              |

The actual gateway/infra ports come from `apps/gateway/.env` and `docker/.env`; `pnpm apphost open` prints the live values.

### Useful `pnpm dev` flags

```sh
pnpm apphost dev --no-seed        # skip seeding (still migrates)
pnpm apphost dev --skip-db        # skip Prisma entirely
pnpm apphost dev --no-apps        # prepare infra/DB/dashboard, no Nx services
pnpm apphost dev --no-infra       # assume infra is already up
pnpm apphost dev --no-dashboard   # no Aspire dashboard; apps use their .env OTLP target
pnpm apphost dev --no-mock-ai     # don't start mock-ai-scorer
pnpm apphost dev --skip-env       # don't copy/generate env files or JWT keys
```

## Aspire dashboard

The dashboard runs as a standalone container:

```sh
pnpm apphost aspire:up      # start/reuse it
pnpm apphost aspire:logs    # tail dashboard logs
pnpm apphost aspire:down    # remove it
```

Ports can be changed without touching app `.env` files:

```sh
APPHOST_ASPIRE_UI_PORT=18888 \
APPHOST_ASPIRE_GRPC_PORT=14317 \
APPHOST_ASPIRE_OTLP_HTTP_PORT=14318 \
pnpm dev
```

`pnpm dev` exports `OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:<http port>` to every Nx service. The dashboard's frontend token is disabled because the container binds only to `127.0.0.1` for local development. Do not expose these ports publicly.

Grafana LGTM uses `4317`/`4318`, so AppHost defaults to `14317`/`14318` and exports `OTEL_EXPORTER_OTLP_ENDPOINT` accordingly. Set the `APPHOST_ASPIRE_*` ports above if you prefer different ones. The standalone dashboard shows OTLP traces, metrics and logs; it has no resource list/console logs because no Aspire resource service is running.

## Commands

```sh
pnpm dev                        # everything (see above)
pnpm apphost help
pnpm apphost status             # infra + app health + dashboard status
pnpm apphost services
pnpm apphost doctor             # toolchain + env problems
pnpm apphost env:init           # copy missing .env files only
pnpm apphost env:check          # report blocking/missing values (never prints secrets)
pnpm apphost infra:up
pnpm apphost infra:ps
pnpm apphost infra:logs [svc]
pnpm apphost infra:down
pnpm apphost db:setup [--no-seed|--reset]
pnpm apphost serve <name|all>
pnpm apphost serve:list
pnpm apphost aspire:up
pnpm apphost aspire:logs
pnpm apphost aspire:down
pnpm apphost open
```

`serve` is foreground. `pnpm dev` starts one Nx child process per service so a crashing service can be reported clearly.

## Service map

| Service        | Kind      | gRPC port | Health                |
| -------------- | --------- | --------- | --------------------- |
| gateway        | http      | 3000      | `:3000/health/ready`  |
| auth           | grpc      | 50051     | `:9101/health/ready`  |
| authorization  | grpc      | 50052     | `:9108/health/ready`  |
| exam           | grpc      | 50053     | `:9102/health/ready`  |
| achievement    | grpc      | 50054     | `:9103/health/ready`  |
| resource       | grpc      | 50055     | `:9104/health/ready`  |
| file-service   | grpc      | 50056     | `:9106/health/ready`  |
| live           | grpc+http | 50057     | `:1511/health/ready`  |
| notification   | grpc+http | 50060     | `:50061/health/ready` |
| mock-ai-scorer | worker    | -         | `:9110/health/ready`  |

## Env and secrets

- `.env` files are gitignored; `env:init` only copies missing files and never overwrites real ones.
- If `apps/auth/.env`, `apps/gateway/.env`, `apps/live/.env` or `docker/.env.services` contain placeholder JWT keys, `pnpm dev` generates a local RSA pair and fills them. Use real keys from the README's "JWT / RSA Keys" section for shared or deployed environments.
- Google OAuth values stay as `change-me` unless you configure Google sign-in.
- Infra defaults come from `docker/.env.example`: Postgres 5433, Redis 6380, RabbitMQ 5672/15672, MinIO 9000/9001, Adminer 8090, RedisInsight 8002.

For the fully Dockerized stack (Envoy, observability, built images), use `docker/docker-compose.yaml` as documented in `docs/operations.md`. AppHost targets the local Nx dev workflow.
