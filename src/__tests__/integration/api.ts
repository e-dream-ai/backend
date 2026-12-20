import { readdirSync } from "fs";
import path from "path";
import express from "express";
import request from "supertest";
import type {
  DataSource,
  DataSourceOptions,
  MigrationInterface,
} from "typeorm";
import { vi } from "vitest";
import type { Actor } from "./factories";
import { fakeRedis, queueState, r2Send } from "./fakes";

/**
 * Runs the real routes, middlewares, controllers and SQL against a real
 * Postgres. Import this module before anything that reaches the database.
 */

vi.mock("clients/redis.client", async () => ({
  redisClient: (await import("./fakes")).fakeRedis,
}));

vi.mock("bullmq", async () => {
  const { FakeQueue } = await import("./fakes");
  return { Queue: FakeQueue, QueueEvents: FakeQueue };
});

vi.mock("clients/r2.client", async (importOriginal) => {
  const { r2Client } =
    await importOriginal<typeof import("clients/r2.client")>();
  const { r2Send: send } = await import("./fakes");
  Object.assign(r2Client, { send });
  return { r2Client };
});

vi.mock("clients/google-analytics", () => ({
  tracker: {
    sendEvent: vi.fn(),
    sendEventWithRequestContext: vi.fn(),
    sendEventWithSocketRequestContext: vi.fn(),
  },
}));

/** The request log does not follow the LOGGING setting. */
vi.mock("middlewares/http-logger.middleware", () => ({
  httpLogger: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

/**
 * TypeORM loads entities from a glob with Node's own import, which gives other
 * classes than the ones the tests and the app import. Pass the classes instead.
 */
vi.mock("database/app-data-source", async (importOriginal) => {
  const { default: source } =
    await importOriginal<typeof import("database/app-data-source")>();
  const { DataSource: Source } = await import("typeorm");
  const entities = Object.values(await import("entities"));
  return {
    default: new Source({
      ...source.options,
      entities,
      migrations: [],
    } as DataSourceOptions),
  };
});

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "::1"];
const TEST_DATABASE = "testdb";
const MIGRATION_LOCK = 595;

/**
 * These tests write to the database, and the normal `.env` points at the
 * shared staging one, so only a local test database is accepted.
 */
export const assertTestDatabase = (options: {
  host?: unknown;
  database?: unknown;
}): void => {
  const { host, database } = options;
  if (!LOCAL_HOSTS.includes(String(host)) || database !== TEST_DATABASE) {
    throw new Error(
      `Integration tests only run on a local "${TEST_DATABASE}" database, not "${database}" on "${host}". Unset the TYPEORM_* variables of your shell.`,
    );
  }
};

const loadMigrations = async () => {
  const directory = path.join(__dirname, "..", "..", "migrations");
  const files = readdirSync(directory).filter((file) => file.endsWith(".ts"));
  const modules = await Promise.all(
    files.map(
      (file): Promise<Record<string, new () => MigrationInterface>> =>
        import(path.join(directory, file)),
    ),
  );
  return modules.flatMap((module) => Object.values(module));
};

const connect = async (source: DataSource) => {
  assertTestDatabase(source.options);
  source.setOptions({ migrations: await loadMigrations() });
  try {
    await source.initialize();
  } catch (cause) {
    throw new Error(
      "Could not open the test database. See \"Integration tests\" in README.md to start one.",
      { cause },
    );
  }

  // Test files run at the same time, so only one at a time may migrate.
  const lock = source.createQueryRunner();
  try {
    await lock.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK]);
    await source.runMigrations();
  } finally {
    await lock.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK]);
    await lock.release();
  }
};

let app: express.Application;

export const startTestApi = async (): Promise<void> => {
  const { default: appDataSource } = await import("database/app-data-source");
  await connect(appDataSource);

  const { registerMiddlewares } = await import("middlewares/middleware");
  const { registerRoutes } = await import("routes/v1/router");
  app = express();
  registerMiddlewares(app);
  registerRoutes(app);
};

export const stopTestApi = async (): Promise<void> => {
  const { default: appDataSource } = await import("database/app-data-source");
  if (appDataSource.isInitialized) await appDataSource.destroy();
};

/** Makes the outside services work again. Database rows stay. */
export const resetFakes = (): void => {
  fakeRedis.entries.clear();
  queueState.failing = false;
  r2Send.mockClear();
};

/** Requests to `/api/v1`, signed in as the actor with a real API key. */
export const as = (actor: Actor) => {
  const agent = request
    .agent(app)
    .set("Authorization", `Api-Key ${actor.apiKey}`);
  const url = (route: string) => `/api/v1${route}`;
  return {
    get: (route: string) => agent.get(url(route)),
    post: (route: string) => agent.post(url(route)),
    put: (route: string) => agent.put(url(route)),
    delete: (route: string) => agent.delete(url(route)),
  };
};

export const asAnonymous = () => request(app);
