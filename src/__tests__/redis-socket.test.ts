import { beforeEach, describe, expect, it, vi } from "vitest";
describe("redis client config and socket helpers", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("redis client uses REDISCLOUD_URL when present", async () => {
    vi.doMock("shared/env", () => ({
      __esModule: true,
      default: { REDISCLOUD_URL: "redis://user:pass@host:6379" },
      env: { REDISCLOUD_URL: "redis://user:pass@host:6379" },
    }));
    const Ctor = vi.fn();
    vi.doMock("ioredis", () => ({ __esModule: true, default: Ctor }));

    const { redisClient } = await import("clients/redis.client");
    expect(redisClient).toBeDefined();
    expect(Ctor).toHaveBeenCalledWith(
      "redis://user:pass@host:6379",
      expect.objectContaining({ maxRetriesPerRequest: null }),
    );
  });

  it("redis client uses host/port/password when URL missing", async () => {
    vi.doMock("shared/env", () => ({
      __esModule: true,
      default: { REDIS_HOST: "h", REDIS_PORT: 6380, REDIS_PASSWORD: "p" },
      env: { REDIS_HOST: "h", REDIS_PORT: 6380, REDIS_PASSWORD: "p" },
    }));
    const Ctor = vi.fn();
    vi.doMock("ioredis", () => ({ __esModule: true, default: Ctor }));

    const { redisClient } = await import("clients/redis.client");
    expect(redisClient).toBeDefined();
    expect(Ctor).toHaveBeenCalledWith(
      { host: "h", port: 6380, password: "p" },
      expect.objectContaining({ maxRetriesPerRequest: null }),
    );
  });
});
