import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RequestType, ResponseType } from "types/express.types";

describe("playlist get endpoints", () => {
  const createReqRes = (userOverrides: Record<string, unknown> = {}) => {
    const req = {
      body: {},
      params: {},
      query: {},
      headers: {},
      cookies: {},
    } as unknown as RequestType;
    const json = vi.fn();
    const status = vi.fn(() => ({ json }));
    const user = {
      id: 1,
      uuid: "u1",
      role: { name: "user" },
      nsfw: false,
      ...userOverrides,
    };
    const res = {
      status,
      locals: { user },
      cookies: {},
    } as unknown as ResponseType;
    return { req, res, json, status };
  };

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("handleGetPlaylist enforces NSFW/hidden and returns transformed with totals", async () => {
    const { req, res, json, status } = createReqRes();
    (req as unknown as { params: { uuid: string } }).params.uuid = "p1";
    const playlist = {
      id: 9,
      user: { id: 1 },
      nsfw: false,
      hidden: false,
    };
    vi.doMock("utils/playlist.util", () => ({
      __esModule: true,
      findOnePlaylistWithoutItems: vi.fn().mockResolvedValue(playlist),
      getPlaylistSelectedColumns: () => ({}),
      computePlaylistThumbnailRecursive: vi.fn(),
    }));
    vi.doMock("utils/playlist-summary.util", () => ({
      attachPlaylistProgress: vi.fn().mockResolvedValue(undefined),
      computePlaylistTotals: vi.fn().mockResolvedValue({
        totalDurationSeconds: 123,
        totalDreamCount: 7,
        progress: {
          total: 10,
          completed: 7,
          queued: 2,
          inProgress: 1,
          failed: 0,
          idle: 0,
          remaining: 3,
        },
      }),
    }));
    vi.doMock("utils/transform.util", () => ({
      __esModule: true,
      transformPlaylistWithSignedUrls: vi
        .fn()
        .mockImplementation((p: unknown) => p),
    }));
    vi.doMock("utils/user.util", () => ({
      __esModule: true,
      isAdmin: () => false,
    }));
    vi.doMock("utils/responses.util", () => ({
      __esModule: true,
      jsonResponse: (p: unknown) => p,
      handleNotFound: vi.fn(),
    }));

    const { handleGetPlaylist } = await import(
      "controllers/playlist.controller"
    );
    await handleGetPlaylist(req, res);
    expect(status).toHaveBeenCalledWith(200);
    const payload = json.mock.calls[0][0];
    expect(payload.data.playlist.totalDurationSeconds).toBe(123);
    expect(payload.data.playlist.totalDreamCount).toBe(7);
    expect(payload.data.playlist.progress).toEqual({
      total: 10,
      completed: 7,
      queued: 2,
      inProgress: 1,
      failed: 0,
      idle: 0,
      remaining: 3,
    });
  });

  it("handleGetPlaylistItems selects the retained owner id", async () => {
    const { req, res, status } = createReqRes();
    (req as unknown as { params: { uuid: string } }).params.uuid = "p1";
    const findOne = vi.fn().mockResolvedValue({
      id: 9,
      userId: 92,
      user: null,
      hidden: false,
    });
    vi.doMock("database/repositories", () => ({
      playlistRepository: { findOne },
    }));
    vi.doMock("utils/playlist.util", () => ({
      getPaginatedPlaylistItems: vi.fn().mockResolvedValue({
        items: [],
        totalCount: 0,
      }),
      computePlaylistThumbnailRecursive: vi.fn(),
    }));
    vi.doMock("utils/transform.util", () => ({
      transformPlaylistItemsWithSignedUrls: vi.fn().mockResolvedValue([]),
    }));
    vi.doMock("utils/playlist-summary.util", () => ({
      attachPlaylistProgress: vi.fn().mockResolvedValue(undefined),
      computePlaylistTotals: vi.fn(),
    }));
    vi.doMock("services/job-progress.service", () => ({
      attachDreamProgress: vi.fn().mockResolvedValue(undefined),
    }));
    vi.doMock("utils/user.util", () => ({ isAdmin: () => false }));
    vi.doMock("utils/responses.util", () => ({
      jsonResponse: (payload: unknown) => payload,
      handleNotFound: vi.fn(),
      handleInternalServerError: vi.fn(),
    }));

    const { handleGetPlaylistItems } = await import(
      "controllers/playlist.controller"
    );
    await handleGetPlaylistItems(req, res);

    expect(findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({ userId: true }),
      }),
    );
    expect(status).toHaveBeenCalledWith(200);
  });
});
