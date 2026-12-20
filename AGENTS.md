# AGENT.md — backend

## Overview

Main API server for infinidream.ai. Handles authentication, dream CRUD, job orchestration, real-time updates, and playlist management.

## Stack

- **Runtime:** Node 26.x, TypeScript
- **Framework:** Express
- **Database:** PostgreSQL via TypeORM (entities in `src/entities/`, migrations in `src/migrations/`)
- **Queue:** BullMQ + Redis (via ioredis)
- **Auth:** WorkOS (session cookies + Bearer tokens), Passport.js (API key strategy)
- **Real-time:** Socket.IO with Redis adapter
- **Storage:** AWS S3 + Cloudflare R2 (via @aws-sdk)
- **Monitoring:** Bugsnag
- **Package manager:** pnpm 12. Overrides and supply-chain rules are in `pnpm-workspace.yaml`. Use `pnpm exec`, not `npx`

## Project Structure

```
src/
  controllers/    # Route handlers
  entities/       # TypeORM entity definitions
  migrations/     # Database migrations
  routes/         # Express route definitions
  services/       # Business logic
  socket/         # Socket.IO namespaces & handlers
  middlewares/     # Auth, error handling, etc.
  schemas/        # Request validation schemas
  clients/        # External service clients (R2, Redis, WorkOS, etc.)
  shared/         # Shared types and utilities
  __tests__/      # Test files
```

## Commands

```bash
pnpm run dev                # Dev server with hot reload
pnpm run build              # Compile TypeScript
pnpm run test               # All tests (Vitest)
pnpm run test:unit          # Unit tests only
pnpm run test:integration   # Integration tests only; need a local Postgres, see README.md
pnpm run test:coverage      # Unit tests with coverage; details in coverage/index.html
pnpm run test:integration:coverage # Integration tests with coverage, in the same place
pnpm run lint:fix           # Auto-fix ESLint issues
pnpm run typecheck          # TypeScript type checking
pnpm run migration:show     # List migrations: [X] applied, [ ] pending
pnpm run migration:check    # Fail if the database schema differs from the entities (read-only)
pnpm run migration:run      # Apply pending migrations — SEE WARNING BELOW
pnpm run migration:generate # Generate migration from entity changes
pnpm run migration:revert   # Revert last migration
```

## Local Dev Connects to Shared Staging

`.env` here points at the **staging** RDS (`edream-postgres-db-staging...`), not a
local Postgres. Everything you do locally reads and writes the database that other
developers and the deployed stage frontend are using.

**So do not run `migration:run` as a reflex after `git pull`.** This service deploys
to Heroku on push to `stage`, and the Heroku release phase (`release:` in `Procfile`)
applies pending migrations there before the new version goes live. A migration file
arriving in your working tree is therefore almost always one that staging _already
has_ — you pulled the source, not a pending change. The app itself never runs
migrations on boot (`migrationsRun: false`) and `TYPEORM_SYNCHRONIZE=false`, so the
dev server won't apply anything on startup either.

Check before acting: `pnpm run migration:show`. Run `migration:run` only against a
genuine `[ ]`, normally a migration you just generated yourself.

Note that `src/migrations/` is the authority on schema, not `src/entities/` alone:
some indexes are marked `{ synchronize: false }` (e.g. `IDX_USER_EMAIL_LOWER`, a
functional index on `lower(email)`) and exist only because a migration created them.

## Controller Tests

Test controllers as integration tests (`src/__tests__/*.integration.test.ts`): real
routes, middlewares and SQL on a local Postgres, with no mocked repositories.
`src/__tests__/integration/` has the helpers: `api.ts` starts the app and signs in
with an API key, `factories.ts` makes rows, `fakes.ts` stands in for Redis, BullMQ
and R2. Vitest loads the rest itself for every integration test: `global-setup.ts`
applies the migrations once before the tests start, and `setup.ts` puts the fakes in
place. Tests share the database and never clean it, so make your own users and
content and only check those. Name the commit of a past bug above its regression
test.

## Key Patterns

- REST API routes under `src/routes/`
- TypeORM entities define the database schema
- BullMQ queues dispatch GPU jobs to the worker service
- Socket.IO `/remote-control` namespace streams job progress and preview frames
- Swagger docs available via swagger-ui-express

## Deployment

Heroku — push to `stage` or `main` branch. On every release, the `release:` process in
`Procfile` runs `npm run migration:release` (TypeORM CLI against compiled `dist/`) once,
before any dyno starts the new version. If a migration fails, the deploy is aborted
and the previous version keeps running.
