import type { DataSourceOptions } from "typeorm";
import { vi } from "vitest";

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
