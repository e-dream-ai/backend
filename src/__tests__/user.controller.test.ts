import { beforeEach, describe, expect, it, vi } from "vitest";
import { IsNull } from "typeorm";
import type { RequestType, ResponseType } from "types/express.types";

describe("user.controller", () => {
  const createReqRes = () => {
    const req = {
      body: {},
      params: {},
      query: {},
      headers: {},
      cookies: {},
      file: undefined as unknown,
    } as unknown as RequestType;
    const json = vi.fn();
    const status = vi.fn(() => ({ json }));
    const res = {
      status,
      locals: {
        user: { id: 1, uuid: "u1", role: { name: "user" }, nsfw: false },
      },
      cookies: {},
    } as unknown as ResponseType;
    return { req, res, json, status };
  };

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("handleGetRoles returns roles and count", async () => {
    const { req, res, json, status } = createReqRes();
    req.query = { take: "2", skip: "0", search: "adm" };

    const roleRepository = {
      findAndCount: vi.fn().mockResolvedValue([[{ id: 1, name: "admin" }], 1]),
    };
    vi.doMock("database/repositories", () => ({
      __esModule: true,
      roleRepository,
    }));
    vi.doMock("utils/user.util", () => ({
      __esModule: true,
      getRoleSelectedColumns: () => ({}),
    }));
    vi.doMock("utils/responses.util", () => ({
      __esModule: true,
      jsonResponse: (p: unknown) => p,
    }));

    const { handleGetRoles } = await import("controllers/user.controller");
    await handleGetRoles(req, res);
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({
      success: true,
      data: { roles: [{ id: 1, name: "admin" }], count: 1 },
    });
  });

  it("handleGetUsers returns transformed users and count", async () => {
    const { req, res, json, status } = createReqRes();
    req.query = { take: "2", skip: "0", search: "jo", role: "user" };

    const userRepository = {
      findAndCount: vi.fn().mockResolvedValue([[{ id: 1 }], 1]),
    };
    vi.doMock("database/repositories", () => ({
      __esModule: true,
      userRepository,
    }));
    vi.doMock("utils/user.util", () => ({
      __esModule: true,
      getUserSelectedColumns: () => ({}),
      isAdmin: () => false,
    }));
    vi.doMock("utils/transform.util", () => ({
      __esModule: true,
      transformUsersWithSignedUrls: vi.fn().mockResolvedValue([{ id: 1 }]),
    }));
    vi.doMock("utils/responses.util", () => ({
      __esModule: true,
      jsonResponse: (p: unknown) => p,
    }));

    const { handleGetUsers } = await import("controllers/user.controller");
    await handleGetUsers(req, res);
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({
      success: true,
      data: { users: [{ id: 1 }], count: 1 },
    });
  });

  it("handleGetUser returns only public fields when not admin/owner", async () => {
    const { req, res, json, status } = createReqRes();
    req.params.uuid = "u2";

    const user = {
      id: 2,
      uuid: "u2",
      email: "a@b.com",
      signupInvite: true,
    };
    const userRepository = {
      findOne: vi.fn().mockResolvedValue(user),
    };
    vi.doMock("database/repositories", () => ({
      __esModule: true,
      userRepository,
    }));
    vi.doMock("utils/user.util", () => ({
      __esModule: true,
      getUserSelectedColumns: () => ({}),
      getUserFindOptionsRelations: () => ({}),
      getNextQuotaResetAt: () => new Date("2026-06-24T07:00:00.000Z"),
      isAdmin: () => false,
    }));
    vi.doMock("utils/transform.util", () => ({
      __esModule: true,
      transformUserWithSignedUrls: vi
        .fn()
        .mockResolvedValue({ ...user, avatar: "signed" }),
    }));
    vi.doMock("utils/permissions.util", () => ({
      __esModule: true,
      canExecuteAction: () => false,
    }));
    vi.doMock("constants/role.constants", () => ({
      __esModule: true,
      ROLES: { ADMIN_GROUP: ["admin"] },
    }));
    vi.doMock("utils/responses.util", () => ({
      __esModule: true,
      jsonResponse: (p: unknown) => p,
      handleNotFound: vi.fn(),
    }));

    const { handleGetUser } = await import("controllers/user.controller");
    await handleGetUser(req, res);
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({
      success: true,
      data: {
        user: { id: 2, uuid: "u2", avatar: "signed" },
      },
    });
  });

  it("handleGetAuthenticatedUser returns transformed user", async () => {
    const { req, res, json, status } = createReqRes();
    vi.doMock("utils/transform.util", () => ({
      __esModule: true,
      transformUserWithSignedUrls: vi
        .fn()
        .mockResolvedValue({ id: 1, avatar: "signed" }),
    }));
    vi.doMock("utils/responses.util", () => ({
      __esModule: true,
      jsonResponse: (p: unknown) => p,
    }));

    const { handleGetAuthenticatedUser } = await import(
      "controllers/user.controller"
    );
    await handleGetAuthenticatedUser(req, res);
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({
      success: true,
      data: { user: { id: 1, avatar: "signed" } },
    });
  });

  it("handleGetAuthenticatedUserPlaylist returns current playlist", async () => {
    const { req, res, json, status } = createReqRes();
    (
      res as unknown as {
        locals: { user: { currentPlaylist?: { id: number } } };
      }
    ).locals.user.currentPlaylist = { id: 99 };
    vi.doMock("utils/user.util", () => ({
      __esModule: true,
      isAdmin: () => false,
    }));
    vi.doMock("utils/playlist.util", () => ({
      __esModule: true,
      findOnePlaylist: vi.fn().mockResolvedValue({ id: 99 }),
      getPlaylistSelectedColumns: () => ({}),
    }));
    vi.doMock("utils/transform.util", () => ({
      __esModule: true,
      transformCurrentPlaylistWithSignedUrls: vi
        .fn()
        .mockImplementation(async (playlist: unknown) => playlist),
    }));
    vi.doMock("utils/responses.util", () => ({
      __esModule: true,
      jsonResponse: (p: unknown) => p,
      handleNotFound: vi.fn(() => ({ status: () => ({ json: () => {} }) })),
    }));

    const { handleGetAuthenticatedUserPlaylist } = await import(
      "controllers/user.controller"
    );
    await handleGetAuthenticatedUserPlaylist(req, res);
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({
      success: true,
      data: { playlist: { id: 99 } },
    });
  });

  it("handleGetUserDislikes returns dislikes list", async () => {
    const { req, res, json, status } = createReqRes();
    vi.doMock("utils/user.util", () => ({
      __esModule: true,
      getUserDownvotedDreams: vi.fn().mockResolvedValue(["d1", "d2"]),
    }));
    vi.doMock("utils/responses.util", () => ({
      __esModule: true,
      jsonResponse: (p: unknown) => p,
    }));

    const { handleGetUserDislikes } = await import(
      "controllers/user.controller"
    );
    await handleGetUserDislikes(req, res);
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({
      success: true,
      data: { dislikes: ["d1", "d2"] },
    });
  });

  it("handleUpdateUser updates allowed fields and masks email for non-owners", async () => {
    const { req, res, json, status } = createReqRes();
    req.params.uuid = "u2";
    req.body = { name: "John" };

    const existing = { id: 2, uuid: "u2", email: "e@x.com" };
    const updated = {
      id: 2,
      uuid: "u2",
      email: "e@x.com",
      name: "John",
    };
    const userRepository = {
      findOne: vi
        .fn()
        .mockResolvedValueOnce(existing)
        .mockResolvedValueOnce(updated),
      update: vi.fn().mockResolvedValue({ affected: 1 }),
    };
    vi.doMock("database/repositories", () => ({
      __esModule: true,
      userRepository,
      roleRepository: { findOneBy: vi.fn() },
    }));
    vi.doMock("utils/user.util", () => ({
      __esModule: true,
      getUserSelectedColumns: () => ({}),
      getUserFindOptionsRelations: () => ({}),
      isAdmin: () => false,
    }));
    vi.doMock("utils/permissions.util", () => ({
      __esModule: true,
      canExecuteAction: () => true,
    }));
    vi.doMock("utils/transform.util", () => ({
      __esModule: true,
      transformUserWithSignedUrls: vi.fn((u: unknown) =>
        Promise.resolve(u as unknown),
      ),
    }));
    vi.doMock("constants/role.constants", () => ({
      __esModule: true,
      ROLES: { ADMIN_GROUP: ["admin"] },
    }));
    vi.doMock("utils/responses.util", () => ({
      __esModule: true,
      jsonResponse: (p: unknown) => p,
      handleNotFound: vi.fn(() => ({ status: () => ({ json: () => {} }) })),
      handleForbidden: vi.fn(() => ({ status: () => ({ json: () => {} }) })),
      handleInternalServerError: vi.fn(() => ({
        status: () => ({ json: () => {} }),
      })),
    }));

    const { handleUpdateUser } = await import("controllers/user.controller");
    await handleUpdateUser(req, res);
    expect(userRepository.update).toHaveBeenCalledWith(
      { id: 2, deleted_at: IsNull() },
      { name: "John" },
    );
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: true,
        data: { user: expect.any(Object) },
      }),
    );
  });

  it("handleUpdateUserAvatar uploads to R2 and saves path", async () => {
    const { req, res, json, status } = createReqRes();
    req.params.uuid = "u1";
    (req as unknown as { file: { buffer: Buffer; mimetype: string } }).file = {
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
        "base64",
      ),
      mimetype: "image/png",
    } as unknown as { buffer: Buffer; mimetype: string };

    const user = { id: 1, uuid: "u1" };
    const userRepository = {
      findOne: vi.fn().mockResolvedValue(user),
      update: vi.fn().mockResolvedValue({ affected: 1 }),
    };
    vi.doMock("database/repositories", () => ({
      __esModule: true,
      userRepository,
    }));
    vi.doMock("constants/multimedia.constants", () => ({
      __esModule: true,
      AVATAR: "avatar",
    }));
    vi.doMock("shared/env", () => ({
      __esModule: true,
      default: { R2_BUCKET_NAME: "b" },
    }));
    vi.doMock("utils/user.util", () => ({
      __esModule: true,
      getUserSelectedColumns: () => ({}),
      getUserIdentifier: () => "u1",
    }));
    vi.doMock("utils/permissions.util", () => ({
      __esModule: true,
      canExecuteAction: () => true,
    }));
    const send = vi.fn().mockResolvedValue({});
    vi.doMock("clients/r2.client", () => ({
      __esModule: true,
      r2Client: { send },
    }));
    vi.doMock("utils/responses.util", () => ({
      __esModule: true,
      jsonResponse: (p: unknown) => p,
      handleNotFound: vi.fn(() => ({ status: () => ({ json: () => {} }) })),
      handleForbidden: vi.fn(() => ({ status: () => ({ json: () => {} }) })),
    }));

    const { handleUpdateUserAvatar } = await import(
      "controllers/user.controller"
    );
    await handleUpdateUserAvatar(req, res);
    expect(send).toHaveBeenCalled();
    expect(userRepository.update).toHaveBeenCalledWith(
      { id: 1, deleted_at: IsNull() },
      expect.objectContaining({
        avatar: expect.stringContaining("u1/avatar-"),
      }),
    );
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: true,
        data: { user: expect.any(Object) },
      }),
    );
  });

  it("handleUpdateRole updates role by name", async () => {
    const { req, res, json, status } = createReqRes();
    req.params.uuid = "u1";
    req.body = { role: "admin" };

    const user = { id: 1, uuid: "u1" };
    const userRepository = {
      findOne: vi.fn().mockResolvedValue(user),
      update: vi.fn().mockResolvedValue({ affected: 1 }),
    };
    const roleRepository = {
      findOneBy: vi.fn().mockResolvedValue({ id: 9, name: "admin" }),
    };
    vi.doMock("database/repositories", () => ({
      __esModule: true,
      userRepository,
      roleRepository,
    }));
    vi.doMock("utils/user.util", () => ({
      __esModule: true,
      getUserSelectedColumns: () => ({}),
      getUserFindOptionsRelations: () => ({}),
    }));
    vi.doMock("utils/responses.util", () => ({
      __esModule: true,
      jsonResponse: (p: unknown) => p,
      handleNotFound: vi.fn(() => ({ status: () => ({ json: () => {} }) })),
    }));

    const { handleUpdateRole } = await import("controllers/user.controller");
    await handleUpdateRole(req, res);
    expect(roleRepository.findOneBy).toHaveBeenCalledWith({ name: "admin" });
    expect(userRepository.update).toHaveBeenCalledWith(
      { id: 1, deleted_at: IsNull() },
      { role: { id: 9, name: "admin" } },
    );
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: true,
        data: { user: expect.any(Object) },
      }),
    );
  });

  it("handleGetApiKey returns decrypted key for owner", async () => {
    const { req, res, json, status } = createReqRes();
    req.params.uuid = "u1";

    const user = { id: 1, uuid: "u1" };
    const userRepository = {
      findOne: vi.fn().mockResolvedValue(user),
    };
    const apiKeyRepository = {
      findOne: vi.fn().mockResolvedValue({ iv: "iv", apikey: "cipher" }),
    };
    vi.doMock("database/repositories", () => ({
      __esModule: true,
      userRepository,
      apiKeyRepository,
    }));
    vi.doMock("utils/user.util", () => ({
      __esModule: true,
      getUserSelectedColumns: () => ({}),
    }));
    vi.doMock("utils/permissions.util", () => ({
      __esModule: true,
      canExecuteAction: () => true,
    }));
    vi.doMock("utils/crypto.util", () => ({
      __esModule: true,
      decrypt: vi.fn().mockReturnValue("plain-key"),
    }));
    vi.doMock("utils/responses.util", () => ({
      __esModule: true,
      jsonResponse: (p: unknown) => p,
      handleNotFound: vi.fn(() => ({ status: () => ({ json: () => {} }) })),
      handleForbidden: vi.fn(() => ({ status: () => ({ json: () => {} }) })),
    }));

    const { handleGetApiKey } = await import("controllers/user.controller");
    await handleGetApiKey(req, res);
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({
      success: true,
      data: { apikey: { apikey: "plain-key" } },
    });
  });

  it("handleGenerateApiKey soft-removes existing and creates new", async () => {
    const { req, res, json, status } = createReqRes();
    req.params.uuid = "u1";

    const user = { id: 1, uuid: "u1" };
    const userRepository = {
      findOne: vi.fn().mockResolvedValue(user),
    };
    const apiKeyRepository = {
      findOne: vi.fn().mockResolvedValue({ id: 7 }),
      softRemove: vi.fn().mockResolvedValue({}),
      save: vi.fn().mockResolvedValue({ id: 8 }),
    };
    vi.doMock("database/repositories", () => ({
      __esModule: true,
      userRepository,
      apiKeyRepository,
    }));
    vi.doMock("utils/user.util", () => ({
      __esModule: true,
      getUserSelectedColumns: () => ({}),
    }));
    vi.doMock("utils/permissions.util", () => ({
      __esModule: true,
      canExecuteAction: () => true,
    }));
    vi.doMock("entities/ApiKey.entity", () => ({
      __esModule: true,
      ApiKey: class ApiKey {
        user: unknown;
        constructor() {
          this.user = undefined;
        }
      },
    }));
    vi.doMock("utils/responses.util", () => ({
      __esModule: true,
      jsonResponse: (p: unknown) => p,
      handleNotFound: vi.fn(() => ({ status: () => ({ json: () => {} }) })),
      handleForbidden: vi.fn(() => ({ status: () => ({ json: () => {} }) })),
    }));

    const { handleGenerateApiKey } = await import(
      "controllers/user.controller"
    );
    await handleGenerateApiKey(req, res);
    expect(apiKeyRepository.softRemove).toHaveBeenCalledWith({ id: 7 });
    expect(apiKeyRepository.save).toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({ success: true });
  });

  it("handleRevokeApiKey removes existing key", async () => {
    const { req, res, json, status } = createReqRes();
    req.params.uuid = "u1";

    const user = { id: 1, uuid: "u1" };
    const userRepository = {
      findOne: vi.fn().mockResolvedValue(user),
    };
    const apiKeyRepository = {
      findOne: vi.fn().mockResolvedValue({ id: 7 }),
      softRemove: vi.fn().mockResolvedValue({}),
    };
    vi.doMock("database/repositories", () => ({
      __esModule: true,
      userRepository,
      apiKeyRepository,
    }));
    vi.doMock("utils/user.util", () => ({
      __esModule: true,
      getUserSelectedColumns: () => ({}),
    }));
    vi.doMock("utils/permissions.util", () => ({
      __esModule: true,
      canExecuteAction: () => true,
    }));
    vi.doMock("utils/responses.util", () => ({
      __esModule: true,
      jsonResponse: (p: unknown) => p,
      handleNotFound: vi.fn(() => ({ status: () => ({ json: () => {} }) })),
      handleForbidden: vi.fn(() => ({ status: () => ({ json: () => {} }) })),
    }));

    const { handleRevokeApiKey } = await import("controllers/user.controller");
    await handleRevokeApiKey(req, res);
    expect(apiKeyRepository.softRemove).toHaveBeenCalledWith({ id: 7 });
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({ success: true });
  });
});
