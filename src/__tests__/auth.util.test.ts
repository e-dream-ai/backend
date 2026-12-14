import { beforeEach, describe, expect, it, vi } from "vitest";
import type { JwtPayload } from "jsonwebtoken";

describe("auth.util", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  const mockEnv = (overrides: Record<string, unknown> = {}) => {
    const baseEnv = {
      AWS_REGION: "us-east-1",
      AWS_COGNITO_USER_POOL_ID: "pool",
      API_KEYS: undefined,
      ...overrides,
    };
    vi.doMock("shared/env", () => ({
      __esModule: true,
      default: baseEnv,
      env: baseEnv,
    }));
  };

  async function isolateImport<T>(factory: () => Promise<T>): Promise<T> {
    vi.resetModules();
    return factory();
  }

  it("validateCognitoJWT throws on missing header", async () => {
    await isolateImport(async () => {
      mockEnv();

      const decodeMock = vi.fn().mockReturnValue(null);
      vi.doMock("jsonwebtoken", () => ({
        __esModule: true,
        default: { decode: decodeMock },
        decode: decodeMock,
      }));

      const { validateCognitoJWT } = await import("utils/auth.util");

      await expect(validateCognitoJWT("token")).rejects.toThrow(
        "Invalid token.",
      );
      return {};
    });
  });

  it("validateCognitoJWT returns payload on valid token", async () => {
    await isolateImport(async () => {
      mockEnv();

      const decodeMock = vi.fn().mockReturnValue({ header: { kid: "kid1" } });
      const verifyMock = vi
        .fn()
        .mockReturnValue({ username: "u1" } as JwtPayload);

      vi.doMock("jsonwebtoken", () => ({
        __esModule: true,
        default: { decode: decodeMock, verify: verifyMock },
        decode: decodeMock,
        verify: verifyMock,
      }));

      const getSigningKey = vi.fn().mockResolvedValue({
        getPublicKey: () => "pub",
      });

      const jwksFactory = vi.fn().mockReturnValue({ getSigningKey });
      vi.doMock("jwks-rsa", () => ({ __esModule: true, default: jwksFactory }));

      const { validateCognitoJWT } = await import("utils/auth.util");
      const payload = await validateCognitoJWT("token");

      expect(jwksFactory).toHaveBeenCalledWith({
        cache: true,
        jwksUri: expect.stringContaining("/.well-known/jwks.json"),
      });
      expect(getSigningKey).toHaveBeenCalledWith("kid1");
      expect(verifyMock).toHaveBeenCalled();
      expect(payload).toEqual({ username: "u1" });

      return {};
    });
  });

  it("validateApiKey returns userId from ENV API_KEYS", async () => {
    await isolateImport(async () => {
      const apiKeys = [{ userId: 42, apiKey: "abc" }];
      mockEnv({ API_KEYS: apiKeys });

      const repo = { findOne: vi.fn() };
      const getRepository = vi.fn().mockReturnValue(repo);
      vi.doMock("database/app-data-source", () => ({
        __esModule: true,
        default: { getRepository },
      }));

      vi.doMock("utils/crypto.util", () => ({
        __esModule: true,
        hashApiKey: vi.fn().mockReturnValue("hash"),
      }));

      const { validateApiKey } = await import("utils/auth.util");
      const userId = await validateApiKey("abc");

      expect(userId).toBe(42);
      expect(repo.findOne).not.toHaveBeenCalled();
      return {};
    });
  });

  it("validateApiKey hits DB when not found in ENV", async () => {
    await isolateImport(async () => {
      mockEnv({ API_KEYS: [] });

      const repo = {
        findOne: vi.fn().mockResolvedValue({ user: { id: 7 } }),
      };
      const getRepository = vi.fn().mockReturnValue(repo);

      vi.doMock("database/app-data-source", () => ({
        __esModule: true,
        default: { getRepository },
      }));

      vi.doMock("utils/crypto.util", () => ({
        __esModule: true,
        hashApiKey: vi.fn().mockReturnValue("hashed-value"),
      }));

      const { validateApiKey } = await import("utils/auth.util");
      const userId = await validateApiKey("xyz");

      expect(getRepository).toHaveBeenCalled();
      expect(repo.findOne).toHaveBeenCalledWith({
        where: { hash: "hashed-value" },
        relations: { user: true },
      });
      expect(userId).toBe(7);

      return {};
    });
  });

  it("validateApiKey returns undefined when not found anywhere", async () => {
    await isolateImport(async () => {
      mockEnv({ API_KEYS: [] });

      const repo = { findOne: vi.fn().mockResolvedValue(null) };
      const getRepository = vi.fn().mockReturnValue(repo);
      vi.doMock("database/app-data-source", () => ({
        __esModule: true,
        default: { getRepository },
      }));

      vi.doMock("utils/crypto.util", () => ({
        __esModule: true,
        hashApiKey: vi.fn().mockReturnValue("hash"),
      }));

      const { validateApiKey } = await import("utils/auth.util");
      const userId = await validateApiKey("nope");

      expect(userId).toBeUndefined();
      return {};
    });
  });
});
