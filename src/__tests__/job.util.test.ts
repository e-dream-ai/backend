import { beforeEach, describe, expect, it, vi } from "vitest";
describe("job.util", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("getQueueValues returns values from redis", async () => {
    const lrange = vi.fn().mockResolvedValue(["a", "b"]);
    vi.doMock("clients/redis.client", () => ({
      __esModule: true,
      redisClient: { lrange },
    }));
    vi.doMock("shared/logger", () => ({
      __esModule: true,
      APP_LOGGER: { error: vi.fn() },
    }));
    const { getQueueValues } = await import("utils/job.util");
    const values = await getQueueValues("q");
    expect(values).toEqual(["a", "b"]);
    expect(lrange).toHaveBeenCalledWith("q", 0, -1);
  });

  it("getQueueValues returns [] on redis error and logs", async () => {
    const lrange = vi.fn().mockRejectedValue(new Error("boom"));
    const error = vi.fn();
    vi.doMock("clients/redis.client", () => ({
      __esModule: true,
      redisClient: { lrange },
    }));
    vi.doMock("shared/logger", () => ({
      __esModule: true,
      APP_LOGGER: { error },
    }));
    const { getQueueValues } = await import("utils/job.util");
    const values = await getQueueValues("q");
    expect(values).toEqual([]);
    expect(error).toHaveBeenCalled();
  });
});
