import { beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "entities";

const setUserLastClientPingAt = vi.fn();
const logError = vi.fn();

vi.mock("utils/user.util", () => ({
  __esModule: true,
  setUserLastClientPingAt: (...args: unknown[]) =>
    setUserLastClientPingAt(...args),
}));
vi.mock("shared/logger", () => ({
  __esModule: true,
  APP_LOGGER: { error: (...args: unknown[]) => logError(...args) },
}));

import {
  CLIENT_PING_WRITE_INTERVAL_MS,
  recordClientPing,
  resetClientPingWrites,
} from "utils/client-ping.util";

const user = (id: number) => ({ id }) as User;

describe("recordClientPing", () => {
  beforeEach(() => {
    resetClientPingWrites();
    setUserLastClientPingAt.mockReset().mockResolvedValue(undefined);
    logError.mockReset();
  });

  it("writes the first ping, then at most once per interval", async () => {
    const t = 1_000_000;
    expect(await recordClientPing(user(1), "0.17.3", t)).toBe(true);
    for (let i = 1; i <= 100; i++) {
      expect(await recordClientPing(user(1), "0.17.3", t + i * 10)).toBe(false);
    }
    expect(
      await recordClientPing(
        user(1),
        "0.17.3",
        t + CLIENT_PING_WRITE_INTERVAL_MS,
      ),
    ).toBe(true);
    expect(setUserLastClientPingAt).toHaveBeenCalledTimes(2);
  });

  it("throttles each user separately", async () => {
    await recordClientPing(user(1), "0.17.3", 0);
    await recordClientPing(user(2), "0.17.3", 1);
    await recordClientPing(user(1), "0.17.3", 2);
    expect(setUserLastClientPingAt).toHaveBeenCalledTimes(2);
  });

  it("writes right away when the client version changes", async () => {
    await recordClientPing(user(1), "0.17.2", 0);
    await recordClientPing(user(1), undefined, 1);
    await recordClientPing(user(1), "0.17.3", 2);
    expect(setUserLastClientPingAt).toHaveBeenCalledTimes(2);
    expect(setUserLastClientPingAt).toHaveBeenLastCalledWith(user(1), "0.17.3");
  });

  it("never runs two writes for one user at once", async () => {
    let finish!: () => void;
    setUserLastClientPingAt.mockReturnValueOnce(
      new Promise<void>((resolve) => (finish = resolve)),
    );
    const first = recordClientPing(user(1), "0.17.2", 0);
    // A version change would normally write at once, but one is in flight.
    expect(await recordClientPing(user(1), "0.17.3", 1)).toBe(false);
    finish();
    expect(await first).toBe(true);
    expect(setUserLastClientPingAt).toHaveBeenCalledTimes(1);
  });

  it("logs a failed write instead of throwing, and backs off", async () => {
    setUserLastClientPingAt.mockRejectedValueOnce(
      new Error("timeout exceeded when trying to connect"),
    );
    await expect(recordClientPing(user(1), "0.17.3", 0)).resolves.toBe(true);
    expect(logError).toHaveBeenCalledTimes(1);
    expect(await recordClientPing(user(1), "0.17.3", 10)).toBe(false);
  });
});
