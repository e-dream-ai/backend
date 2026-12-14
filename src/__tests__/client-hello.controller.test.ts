import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  LocalsType,
  RequestType,
  ResponseType,
} from "types/express.types";

const sendEvent = vi.fn();
const setUserLastClientPingAt = vi.fn();
const getUserVotesUpdatedAt = vi.fn();
const voteCount = vi.fn();

vi.mock("clients/google-analytics", () => ({
  __esModule: true,
  tracker: {
    sendEventWithRequestContext: (...args: unknown[]) => sendEvent(...args),
  },
}));
vi.mock("database/repositories", () => ({
  __esModule: true,
  voteRepository: { count: (...args: unknown[]) => voteCount(...args) },
}));
vi.mock("utils/user.util", () => ({
  __esModule: true,
  getNextQuotaResetAt: () => new Date("2026-12-10T00:00:00.000Z"),
  getUserVotesUpdatedAt: (...args: unknown[]) => getUserVotesUpdatedAt(...args),
  setUserLastClientPingAt: (...args: unknown[]) =>
    setUserLastClientPingAt(...args),
}));
vi.mock("utils/simulate-hello.util", () => ({
  __esModule: true,
  applySimulatedHello: () => null,
}));
vi.mock("utils/responses.util", () => ({
  __esModule: true,
  jsonResponse: <T>(p: T) => p,
  handleInternalServerError: vi.fn(),
}));

import {
  handleHello,
  handlePostHello,
  parseHelloReason,
} from "controllers/client.controller";

const createReqRes = (body: unknown, nsfw?: boolean | null) => {
  const req = { body } as unknown as RequestType;
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const res = {
    status,
    locals: {
      user: {
        id: 7,
        uuid: "u-7",
        quota: 100,
        nsfw,
        currentPlaylist: { uuid: "p-1" },
      },
      requestContext: { version: "0.18.0" },
    } as unknown as LocalsType,
  } as unknown as ResponseType;
  return { req, res, json, status };
};

describe("client hello", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    voteCount.mockResolvedValue(3);
    getUserVotesUpdatedAt.mockResolvedValue(
      new Date("2026-12-01T12:00:00.000Z"),
    );
  });

  it("parseHelloReason treats missing or unknown as start", () => {
    expect(parseHelloReason(undefined)).toBe("start");
    expect(parseHelloReason("bogus")).toBe("start");
    expect(parseHelloReason("start")).toBe("start");
    expect(parseHelloReason("refresh")).toBe("refresh");
  });

  it("POST returns nsfw and dislikesUpdatedAt, no dislikesCount", async () => {
    const { req, res, json, status } = createReqRes({ reason: "start" }, true);
    await handlePostHello(req, res);
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({
      success: true,
      data: {
        quota: 100,
        quotaExpiresAt: "2026-12-10T00:00:00.000Z",
        currentPlaylistUUID: "p-1",
        nsfw: true,
        dislikesUpdatedAt: "2026-12-01T12:00:00.000Z",
      },
    });
    expect(voteCount).not.toHaveBeenCalled();
    expect(sendEvent).toHaveBeenCalledWith(res, "u-7", "CLIENT_HELLO", {});
    expect(setUserLastClientPingAt).toHaveBeenCalledWith(
      res.locals.user,
      "0.18.0",
    );
  });

  it("POST nsfw is false when unset and dislikesUpdatedAt null with no votes", async () => {
    getUserVotesUpdatedAt.mockResolvedValue(null);
    const { req, res, json } = createReqRes(undefined, null);
    await handlePostHello(req, res);
    const { data } = json.mock.calls[0][0];
    expect(data.nsfw).toBe(false);
    expect(data.dislikesUpdatedAt).toBeNull();
  });

  it("POST refresh sends CLIENT_REFRESH and still records the ping", async () => {
    const { req, res } = createReqRes({ reason: "refresh" });
    await handlePostHello(req, res);
    expect(sendEvent).toHaveBeenCalledWith(res, "u-7", "CLIENT_REFRESH", {});
    expect(sendEvent).not.toHaveBeenCalledWith(res, "u-7", "CLIENT_HELLO", {});
    expect(setUserLastClientPingAt).toHaveBeenCalledTimes(1);
  });

  it("GET is unchanged: dislikesCount, no nsfw or dislikesUpdatedAt", async () => {
    const { req, res, json } = createReqRes(undefined, true);
    await handleHello(req, res);
    expect(json).toHaveBeenCalledWith({
      success: true,
      data: {
        quota: 100,
        quotaExpiresAt: "2026-12-10T00:00:00.000Z",
        currentPlaylistUUID: "p-1",
        dislikesCount: 3,
      },
    });
    expect(getUserVotesUpdatedAt).not.toHaveBeenCalled();
    expect(sendEvent).toHaveBeenCalledWith(res, "u-7", "CLIENT_HELLO", {});
  });
});
