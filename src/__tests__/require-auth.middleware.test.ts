import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextFunction } from "express";
import type { RequestType, ResponseType } from "types/express.types";

describe("requireAuth middleware", () => {
  const createReqResNext = () => {
    const req: Partial<RequestType> = {
      headers: {},
      cookies: {},
      user: undefined,
    };
    const json = vi.fn();
    const status = vi.fn(() => ({ json }));
    const res: Partial<ResponseType> = {
      status: status as unknown as (code: number) => ResponseType,
      locals: {},
      cookie: vi.fn(),
    };
    const next: NextFunction = vi.fn();
    return {
      req: req as RequestType,
      res: res as ResponseType,
      next,
      json,
      status,
    };
  };

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("routes Api-Key to passport headerapikey strategy and sets user", async () => {
    const { req, res, next } = createReqResNext();
    req.headers.authorization = "Api-Key abc";

    const user = { id: 1 };
    vi.doMock("passport", () => ({
      __esModule: true,
      default: {
        authenticate: vi.fn(
          (
            _strategy: unknown,
            _options: unknown,
            cb: (err: unknown, userObj: unknown) => void,
          ) => {
            return () => cb(null, user);
          },
        ),
      },
      authenticate: vi.fn(
        (
          _strategy: unknown,
          _options: unknown,
          cb: (err: unknown, userObj: unknown) => void,
        ) => {
          return () => cb(null, user);
        },
      ),
    }));

    const { requireAuth } = await import("middlewares/require-auth.middleware");
    await requireAuth(req, res, next);
    expect(next).toHaveBeenCalled();
    expect(req.user).toEqual(user);
    expect(res.locals.user).toEqual(user);
  });

  it("routes to WorkOS when cookie is present", async () => {
    const { req, res, next } = createReqResNext();
    req.cookies = { "wos-session": "cookie" };

    const mockAuth = vi
      .fn()
      .mockResolvedValue({ session: { user: { id: 1 } } });
    const mockSetCtx = vi.fn().mockResolvedValue(undefined);
    vi.doMock("utils/workos.util", () => ({
      __esModule: true,
      authenticateWorkOS: mockAuth,
      setWorkOSUserContext: mockSetCtx,
      updateWorkOSCookie: vi.fn(),
      handleWorkOSAuthFailure: vi.fn(),
    }));

    const { requireAuth } = await import("middlewares/require-auth.middleware");
    await requireAuth(req, res, next);
    expect(mockAuth).toHaveBeenCalled();
    expect(mockSetCtx).toHaveBeenCalled();
    expect(next).toHaveBeenCalled();
  });

  it("routes Bearer to WorkOS auth", async () => {
    const { req, res, next } = createReqResNext();
    req.headers.authorization = "Bearer t";

    const mockAuth = vi
      .fn()
      .mockResolvedValue({ session: { user: { id: 1 } } });
    vi.doMock("utils/workos.util", () => ({
      __esModule: true,
      authenticateWorkOS: mockAuth,
      setWorkOSUserContext: vi.fn(),
      updateWorkOSCookie: vi.fn(),
      handleWorkOSAuthFailure: vi.fn(),
    }));

    const { requireAuth } = await import("middlewares/require-auth.middleware");
    await requireAuth(req, res, next);
    expect(mockAuth).toHaveBeenCalled();
    expect(next).toHaveBeenCalled();
  });

  it("returns 401 with authorization url when missing credentials", async () => {
    const { req, res, next, status, json } = createReqResNext();

    vi.doMock("shared/env", () => ({
      __esModule: true,
      default: { WORKOS_AUTH_URL: "https://example" },
      env: { WORKOS_AUTH_URL: "https://example" },
    }));

    const { requireAuth } = await import("middlewares/require-auth.middleware");
    await requireAuth(req, res, next);

    expect(status).toHaveBeenCalledWith(401);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        data: { authorizationUrl: "https://example" },
      }),
    );
    expect(next).not.toHaveBeenCalled();
  });
});
