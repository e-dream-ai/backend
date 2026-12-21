import "./test-env";
import { vi } from "vitest";

vi.mock("ioredis", () => {
  class MockRedis {
    constructor(..._args: unknown[]) {}
    ping = vi.fn().mockResolvedValue("PONG");
    duplicate = vi.fn().mockImplementation(() => new MockRedis());
    quit = vi.fn().mockResolvedValue(undefined);
    psubscribe = vi.fn().mockResolvedValue(undefined);
    subscribe = vi.fn().mockResolvedValue(undefined);
    publish = vi.fn().mockResolvedValue(undefined);
    on = vi.fn();
    off = vi.fn();
    once = vi.fn();
    removeAllListeners = vi.fn();
  }

  return { default: MockRedis };
});
