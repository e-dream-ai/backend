import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";
import request from "supertest";

describe("/api/v1/health integration", () => {
  const realEnv = process.env;

  beforeAll(() => {
    vi.doMock("@bugsnag/js", () => ({
      __esModule: true,
      default: {
        start: vi.fn(),
        getPlugin: vi.fn().mockReturnValue({
          requestHandler: vi.fn(
            (_req: unknown, _res: unknown, next: (err?: unknown) => void) =>
              next(),
          ),
          errorHandler: vi.fn(
            (
              err: unknown,
              _req: unknown,
              _res: unknown,
              next: (e?: unknown) => void,
            ) => next(err),
          ),
        }),
      },
    }));

    vi.doMock("socket/remote-control", () => ({
      __esModule: true,
      remoteControlConnectionListener: vi.fn(),
    }));

    vi.doMock("services/job-progress.service", () => ({
      __esModule: true,
      jobProgressService: {
        start: vi.fn(),
        stop: vi.fn().mockResolvedValue(undefined),
      },
    }));

    process.env = { ...realEnv };
    Object.assign(process.env, {
      npm_package_version: "1.0.0",
      NODE_ENV: "test",
      PORT: "8888",
      LOGGING: "false",
      LOGGING_LEVEL: "silent",
      AWS_REGION: "us-east-1",
      AWS_ACCESS_KEY_ID: "x",
      AWS_SECRET_ACCESS_KEY: "y",
      AWS_COGNITO_USER_POOL_ID: "pool",
      AWS_COGNITO_APP_CLIENT_ID: "client",
      R2_REGION: "auto",
      R2_ACCOUNT_ID: "acc",
      R2_ACCESS_KEY_ID: "x",
      R2_SECRET_ACCESS_KEY: "y",
      R2_BUCKET_NAME: "b",
      R2_BUCKET_URL: "https://bucket",
      AWS_SES_EMAIL_IDENTITY: "noreply@e.com",
      OPS_EMAIL: "ops@e.com",
      REDISCLOUD_URL: "redis://user:pass@localhost:6379",
      REDIS_HOST: "localhost",
      REDIS_PORT: "6379",
      REDIS_PASSWORD: "pass",
      PRESIGN_SERVICE_URL: "https://presign",
      PRESIGN_SERVICE_API_KEY: "k",
      TYPEORM_CONNECTION: "postgres",
      TYPEORM_DATABASE: "db",
      TYPEORM_DRIVER_EXTRA: "{}",
      TYPEORM_ENTITIES: "src/entities",
      TYPEORM_HOST: "localhost",
      TYPEORM_LOGGING: "false",
      TYPEORM_MIGRATIONS: "src/migrations",
      TYPEORM_PASSWORD: "pass",
      TYPEORM_PORT: "5432",
      TYPEORM_SYNCHRONIZE: "false",
      TYPEORM_USERNAME: "user",
      TYPEORM_SSL: "{}",
      FRONTEND_URL: "https://frontend",
      API_KEYS: "[]",
      SESSION_SECRET: "secret",
      CIPHER_KEY: "cipher",
      WORKOS_CLIENT_ID: "wcid",
      WORKOS_API_KEY: "wapikey",
      WORKOS_CALLBACK_URL: "https://wos/cb",
      WORKOS_COOKIE_PASSWORD: "cookiepass",
      WORKOS_AUTH_URL: "https://wos/auth",
      WORKOS_ORGANIZATION_ID: "org",
      WORKOS_WEBHOOK_SECRET: "whsec",
      BACKEND_DOMAIN: "api.example.com",
      GA_MEASUREMENT_ID: "gaid",
      GA_API_SECRET: "gasec",
      DESIGNED_PLAYLIST_UUID: "p1",
      SHEEP_PLAYLIST_UUID: "p2",
      LOG_ROUTES: "*",
    });

    const mockRepository = {
      find: vi.fn(),
      findOne: vi.fn(),
      save: vi.fn(),
      create: vi.fn(),
      delete: vi.fn(),
    };

    vi.doMock("database/app-data-source", () => ({
      __esModule: true,
      default: {
        isInitialized: true,
        initialize: vi.fn().mockResolvedValue(undefined),
        destroy: vi.fn().mockResolvedValue(undefined),
        query: vi.fn().mockResolvedValue([{ "?column?": 1 }]),
        manager: { query: vi.fn().mockResolvedValue([{ "?column?": 1 }]) },
        getRepository: vi.fn().mockReturnValue(mockRepository),
      },
    }));

    type MockRedis = {
      ping: Mock;
      duplicate: Mock;
      quit: Mock;
      psubscribe: Mock;
      subscribe: Mock;
      publish: Mock;
      on: Mock;
      off: Mock;
      once: Mock;
      removeAllListeners: Mock;
    };

    const createMockRedis: () => MockRedis = () => ({
      ping: vi.fn().mockResolvedValue("PONG"),
      duplicate: vi.fn().mockImplementation(() => createMockRedis()),
      quit: vi.fn().mockResolvedValue(undefined),
      psubscribe: vi.fn().mockResolvedValue(undefined),
      subscribe: vi.fn().mockResolvedValue(undefined),
      publish: vi.fn().mockResolvedValue(undefined),
      on: vi.fn(),
      off: vi.fn(),
      once: vi.fn(),
      removeAllListeners: vi.fn(),
    });

    const mockRedisClient = createMockRedis();

    vi.doMock("clients/redis.client", () => ({
      __esModule: true,
      redisClient: mockRedisClient,
    }));
  });

  afterAll(() => {
    process.env = realEnv;
    vi.restoreAllMocks();
  });

  it("returns ok when db and redis are healthy", async () => {
    const serverMod = await import("server");
    const resources = await serverMod.startServer();
    const res = await request(resources.server).get("/api/v1/health");
    expect(res.status).toBe(200);
    expect(res.body?.success).toBe(true);
    expect(res.body?.data?.db?.ok).toBe(true);
    expect(res.body?.data?.redis?.ok).toBe(true);
    await serverMod.shutdownServer(resources);
  });
});
