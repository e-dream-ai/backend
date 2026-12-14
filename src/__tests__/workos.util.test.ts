import { beforeEach, describe, expect, it, vi } from "vitest";
const { mockAuthenticate, mockGetSession, mockRefresh } = vi.hoisted(() => ({
  mockAuthenticate: vi.fn(),
  mockGetSession: vi.fn(),
  mockRefresh: vi.fn(),
}));

vi.mock("@workos-inc/node", () => ({
  __esModule: true,
  GenericServerException: class extends Error {},
  WorkOS: class {
    userManagement = {
      authenticateWithSessionCookie: mockAuthenticate,
      getSessionFromCookie: mockGetSession,
      loadSealedSession: () => ({ refresh: mockRefresh }),
    };
  },
}));
vi.mock("shared/env", () => ({ __esModule: true, default: {} }));
vi.mock("shared/logger", () => ({ APP_LOGGER: { error: vi.fn() } }));
vi.mock("utils/user.util", () => ({ syncWorkOSUser: vi.fn() }));

import type { NextFunction } from "express";
import type { RequestType, ResponseType } from "types/express.types";
import { requireAuth } from "middlewares/require-auth.middleware";
import { authenticateWorkOS, WorkOSUnavailableError } from "utils/workos.util";

describe("authenticateWorkOS", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockAuthenticate.mockResolvedValue({ authenticated: false });
  });

  it("returns the refreshed session", async () => {
    const session = { accessToken: "new" };
    mockAuthenticate
      .mockResolvedValueOnce({ authenticated: false })
      .mockResolvedValueOnce({ authenticated: true });
    mockRefresh.mockResolvedValue({
      authenticated: true,
      sealedSession: "sealed",
    });
    mockGetSession.mockResolvedValue(session);

    await expect(authenticateWorkOS("cookie")).resolves.toEqual({
      session,
      sealedSession: "sealed",
    });
  });

  it("returns null when the session is over", async () => {
    mockRefresh.mockResolvedValue({
      authenticated: false,
      reason: "invalid_grant",
      retryable: false,
    });

    await expect(authenticateWorkOS("cookie")).resolves.toBeNull();
  });

  it.each(["rate_limit_exceeded", "timeout", "server_error", "network_error"])(
    "throws when the refresh fails temporarily: %s",
    async (reason) => {
      mockRefresh.mockResolvedValue({
        authenticated: false,
        reason,
        retryable: true,
      });

      await expect(authenticateWorkOS("cookie")).rejects.toBeInstanceOf(
        WorkOSUnavailableError,
      );
    },
  );

  it.each([
    new TypeError("fetch failed"),
    Object.assign(new Error("request timed out"), { code: "ERR_JWKS_TIMEOUT" }),
    Object.assign(new Error("Expected 200 OK"), { code: "ERR_JOSE_GENERIC" }),
  ])("throws when the WorkOS keys can't be fetched: %s", async (error) => {
    mockAuthenticate.mockRejectedValue(error);

    await expect(authenticateWorkOS("cookie")).rejects.toBeInstanceOf(
      WorkOSUnavailableError,
    );
  });

  const unreadableRefreshResponse = (rawStatus: number) =>
    Object.assign(new Error("Unexpected error: ParseError"), {
      cause: { name: "ParseError", rawStatus },
    });

  it.each([408, 429, 502, 503])(
    "throws when the refresh answers %i with a body that can't be read",
    async (rawStatus) => {
      mockRefresh.mockRejectedValue(unreadableRefreshResponse(rawStatus));

      await expect(authenticateWorkOS("cookie")).rejects.toBeInstanceOf(
        WorkOSUnavailableError,
      );
    },
  );

  it("returns null when the refresh is refused with a body that can't be read", async () => {
    mockRefresh.mockRejectedValue(unreadableRefreshResponse(403));

    await expect(authenticateWorkOS("cookie")).resolves.toBeNull();
  });

  describe("through requireAuth", () => {
    const request = async () => {
      const status = vi.fn(() => ({ json: vi.fn() }));
      const clearCookie = vi.fn();
      await requireAuth(
        {
          headers: {},
          cookies: { "wos-session": "cookie" },
        } as unknown as RequestType,
        { status, clearCookie, locals: {} } as unknown as ResponseType,
        vi.fn() as NextFunction,
      );
      return { status, clearCookie };
    };

    it("answers 503 and keeps the cookie on a temporary failure", async () => {
      mockRefresh.mockResolvedValue({
        authenticated: false,
        reason: "rate_limit_exceeded",
        retryable: true,
      });
      const { status, clearCookie } = await request();
      expect(status).toHaveBeenCalledWith(503);
      expect(clearCookie).not.toHaveBeenCalled();
    });

    it("answers 401 and clears the cookie when the session is over", async () => {
      mockRefresh.mockResolvedValue({
        authenticated: false,
        reason: "invalid_grant",
        retryable: false,
      });
      const { status, clearCookie } = await request();
      expect(status).toHaveBeenCalledWith(401);
      expect(clearCookie).toHaveBeenCalled();
    });
  });
});
