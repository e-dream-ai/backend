import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type {
  LocalsType,
  RequestType,
  ResponseType,
} from "types/express.types";

describe("dream get endpoints", () => {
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
      signKey: vi.fn(
        (key: string) => `https://worker.example.com/${key}?sig=mocksig`,
      ),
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

  it("handleGetDream returns transformed dream and hides original_video for non-owner browser false", async () => {
    const { req, res, json, status } = createReqRes();
    req.params = { uuid: "d1" };
    req.headers = {};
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

  it("handleGetDream returns 404 when hidden and not allowed", async () => {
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
    mockCommonUtils({ "utils/responses.util": { handleNotFound } });
    const { handleGetDream } = await import("controllers/dream.controller");
    await handleGetDream(req, res);
    expect(handleNotFound).toHaveBeenCalled();
  });

  it("handleGetDreams returns paginated transformed dreams", async () => {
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

  describe("handleGetDreamThumbnail", () => {
    it("returns signed worker URL as JSON when dream has thumbnail", async () => {
      const thumbnailKey = "user1/dream-1/thumbnails/dream-1.jpg";

      const { req, res } = createReqRes();
      req.params = { uuid: "dream-1" };

      const json = vi.fn();
      const set = vi.fn();
      (res as unknown as Record<string, Mock>).json = json;
      (res as unknown as Record<string, Mock>).set = set;

      const dreamRepository = {
        findOne: vi.fn().mockResolvedValue({
          uuid: "dream-1",
          thumbnail: thumbnailKey,
          user: { id: 1 },
          hidden: false,
        }),
      };
      vi.doMock("database/repositories", () => ({
        __esModule: true,
        dreamRepository,
        reportRepository: { find: vi.fn().mockResolvedValue([]) },
      }));
      mockCommonUtils();

      const { handleGetDreamThumbnail } = await import(
        "controllers/dream.controller"
      );
      await handleGetDreamThumbnail(req, res);

      expect(set).toHaveBeenCalledWith(
        "Cache-Control",
        "private, max-age=3600",
      );
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            url: expect.stringContaining(thumbnailKey),
          },
        }),
      );
      const calledUrl = json.mock.calls[0][0].data.url;
      expect(calledUrl).toContain(thumbnailKey);
      expect(calledUrl).toContain("?sig=");
    });

    it("returns 404 when dream has no thumbnail", async () => {
      const { req, res, status } = createReqRes();
      req.params = { uuid: "dream-1" };

      const dreamRepository = {
        findOne: vi.fn().mockResolvedValue({
          uuid: "dream-1",
          thumbnail: null,
          user: { id: 1 },
          hidden: false,
        }),
      };
      vi.doMock("database/repositories", () => ({
        __esModule: true,
        dreamRepository,
        reportRepository: { find: vi.fn().mockResolvedValue([]) },
      }));
      mockCommonUtils();

      const { handleGetDreamThumbnail } = await import(
        "controllers/dream.controller"
      );
      await handleGetDreamThumbnail(req, res);

      expect(status).toHaveBeenCalledWith(404);
    });
  });
});
