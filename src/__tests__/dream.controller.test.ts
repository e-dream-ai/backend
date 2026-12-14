import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  LocalsType,
  RequestType,
  ResponseType,
} from "types/express.types";

describe("dream controller", () => {
  const createReqRes = (
    userOverrides: Partial<ResponseType["locals"]["user"]> = {},
  ) => {
    const req: Partial<RequestType> = {
      body: {},
      params: {},
      query: {},
      headers: {},
      cookies: {},
      get: ((_header: string) => undefined) as unknown as RequestType["get"],
    };

    const json = vi.fn();
    const status = vi.fn(() => ({ json }));
    const user = {
      id: 1,
      uuid: "u1",
      role: { name: "user" },
      nsfw: false,
      ...userOverrides,
    };

    const res: Partial<ResponseType> = {
      status: status as unknown as (code: number) => ResponseType,
      locals: { user } as unknown as LocalsType,
      cookie: vi.fn(),
    };

    return {
      req: req as RequestType,
      res: res as ResponseType,
      json,
      status,
    };
  };

  const mockCommonUtils = (overrides: Record<string, unknown> = {}) => {
    vi.doMock("utils/dream.util", () => ({
      __esModule: true,
      findDreamPlaylistItems: vi.fn().mockResolvedValue([]),
      getDreamSelectedColumns: () => ({}),
      ...(overrides["utils/dream.util"] || {}),
    }));
    vi.doMock("utils/playlist.util", () => ({
      __esModule: true,
      computePlaylistThumbnailRecursive: vi.fn(),
      ...(overrides["utils/playlist.util"] || {}),
    }));
    vi.doMock("utils/transform.util", () => ({
      __esModule: true,
      transformDreamWithSignedUrls: vi.fn().mockImplementation(<T>(d: T) => d),
      transformDreamsWithSignedUrls: vi.fn().mockResolvedValue([{ id: 1 }]),
      ...(overrides["utils/transform.util"] || {}),
    }));
    vi.doMock("utils/request.util", () => ({
      __esModule: true,
      isBrowserRequest: vi.fn().mockReturnValue(false),
      ...(overrides["utils/request.util"] || {}),
    }));
    vi.doMock("utils/user.util", () => ({
      __esModule: true,
      isAdmin: vi.fn().mockReturnValue(false),
      ...(overrides["utils/user.util"] || {}),
    }));
    vi.doMock("utils/responses.util", () => ({
      __esModule: true,
      jsonResponse: <T>(p: T) => p,
      handleNotFound: vi.fn(),
      handleInternalServerError: vi.fn(),
      ...(overrides["utils/responses.util"] || {}),
    }));
  };

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("hides original_video for non-owner, non-browser requests", async () => {
    const { req, res, json, status } = createReqRes();
    req.params = { uuid: "d1" };

    const dream = {
      uuid: "d1",
      user: { id: 2 },
      original_video: "orig",
      hidden: false,
    };

    const dreamRepository = { findOne: vi.fn().mockResolvedValue(dream) };
    vi.doMock("database/repositories", () => ({
      __esModule: true,
      dreamRepository,
      reportRepository: { find: vi.fn().mockResolvedValue([]) },
    }));

    mockCommonUtils();

    const { handleGetDream } = await import("controllers/dream.controller");
    await handleGetDream(req, res);

    expect(status).toHaveBeenCalledWith(200);
    const payload = json.mock.calls[0][0];
    expect(payload.data.dream.original_video).toBeUndefined();
  });

  it("returns 404 for hidden dream and unauthorized user", async () => {
    const { req, res } = createReqRes();
    req.params = { uuid: "d1" };

    const dream = { uuid: "d1", user: { id: 2 }, hidden: true };
    const handleNotFound = vi.fn();

    const dreamRepository = { findOne: vi.fn().mockResolvedValue(dream) };

    vi.doMock("database/repositories", () => ({
      __esModule: true,
      dreamRepository,
      reportRepository: { find: vi.fn().mockResolvedValue([]) },
    }));

    mockCommonUtils({
      "utils/responses.util": { handleNotFound },
    });

    const { handleGetDream } = await import("controllers/dream.controller");
    await handleGetDream(req, res);

    expect(handleNotFound).toHaveBeenCalled();
  });

  it("returns paginated transformed dreams", async () => {
    const { req, res, json, status } = createReqRes();
    req.query = { take: "99999", skip: "0" };

    const dreamRepository = {
      findAndCount: vi.fn().mockResolvedValue([[{ id: 1 }], 1]),
    };

    vi.doMock("database/repositories", () => ({
      __esModule: true,
      dreamRepository,
    }));

    mockCommonUtils();

    const { handleGetDreams } = await import("controllers/dream.controller");
    await handleGetDreams(req, res);

    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({
      success: true,
      data: { dreams: [{ id: 1 }], count: 1 },
    });
  });
});
