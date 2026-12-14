import { vi } from "vitest";
import dotenv from "dotenv";

dotenv.config({ path: ".env.test" });
process.env.npm_package_version ||= "0.0.0-test";
process.env.SECRET_CIPHER_KEY ||= "0".repeat(64);

vi.mock("ioredis", () => {
  class MockRedis {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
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

  return { __esModule: true, default: MockRedis };
});
