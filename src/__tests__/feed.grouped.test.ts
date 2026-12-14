import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RequestType, ResponseType } from "types/express.types";

describe("feed grouped endpoint", () => {
  const createReqRes = () => {
    const req = {
      body: {},
      params: {},
      query: {},
      headers: {},
      cookies: {},
    } as unknown as RequestType;
    const json = vi.fn();
    const status = vi.fn(() => ({ json }));
    const res = {
      status,
      locals: {
        user: { id: 1, uuid: "u1", nsfw: false, role: { name: "user" } },
      },
      cookies: {},
    } as unknown as ResponseType;
    return { req, res, json, status };
  };

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("handleGetGroupedFeed groups dreams into virtual playlists and filters them out", async () => {
    const { req, res, json, status } = createReqRes();
    req.query = { take: "5", skip: "0" };

    const rawFeed = [
      { id: 1, dreamItem: { uuid: "d1" } },
      { id: 2, dreamItem: { uuid: "d2" } },
    ];

    const feedItemRepository = {
      findAndCount: vi.fn().mockResolvedValue([rawFeed, 2]),
    };
    vi.doMock("database/repositories", () => ({
      __esModule: true,
      feedItemRepository,
    }));
    const groupMap = new Map<
      string,
      { id: string; dreams: Array<{ uuid: string }> }
    >();
    groupMap.set("v1", { id: "v1", dreams: [{ uuid: "d1" }] });
    vi.doMock("utils/feed.util", () => ({
      __esModule: true,
      formatFeedResponse: vi.fn().mockResolvedValue(rawFeed),
      getFeedFindOptionsRelations: vi.fn().mockReturnValue({}),
      getFeedFindOptionsWhere: vi.fn().mockReturnValue({}),
      getFeedSelectedColumns: vi.fn().mockReturnValue({}),
      groupFeedDreamItemsByPlaylist: vi.fn().mockReturnValue(groupMap),
    }));
    vi.doMock("utils/transform.util", () => ({
      __esModule: true,
      transformFeedItemsWithSignedUrls: vi.fn().mockResolvedValue(rawFeed),
    }));
    vi.doMock("utils/responses.util", () => ({
      __esModule: true,
      jsonResponse: (p: unknown) => p,
    }));
    vi.doMock("utils/user.util", () => ({
      __esModule: true,
      isAdmin: () => false,
    }));

    const { handleGetGroupedFeed } = await import(
      "controllers/feed.controller"
    );
    await handleGetGroupedFeed(req, res);

    expect(status).toHaveBeenCalledWith(200);
    const payload = json.mock.calls[0][0];
    expect(payload.data.virtualPlaylists.length).toBe(1);
    // Feed should exclude d1 because it is grouped
    expect(
      payload.data.feedItems.find(
        (f: { dreamItem?: { uuid?: string } }) => f.dreamItem?.uuid === "d1",
      ),
    ).toBeUndefined();
    expect(payload.data.count).toBe(2);
  });

  it("handleGetGroupedFeed limits orphans=only to dreams and passes the filter on", async () => {
    const { req, res, status } = createReqRes();
    req.query = { orphans: "only", type: "playlist" };

    const feedItemRepository = {
      findAndCount: vi.fn().mockResolvedValue([[], 0]),
    };
    vi.doMock("database/repositories", () => ({
      __esModule: true,
      feedItemRepository,
    }));
    const getFeedFindOptionsWhere = vi.fn().mockReturnValue({});
    vi.doMock("utils/feed.util", () => ({
      __esModule: true,
      formatFeedResponse: vi.fn().mockResolvedValue([]),
      getFeedFindOptionsRelations: vi.fn().mockReturnValue({}),
      getFeedFindOptionsWhere,
      getFeedSelectedColumns: vi.fn().mockReturnValue({}),
      groupFeedDreamItemsByPlaylist: vi.fn().mockReturnValue(new Map()),
    }));
    vi.doMock("utils/transform.util", () => ({
      __esModule: true,
      transformFeedItemsWithSignedUrls: vi.fn().mockResolvedValue([]),
    }));
    vi.doMock("utils/responses.util", () => ({
      __esModule: true,
      jsonResponse: (p: unknown) => p,
    }));
    vi.doMock("utils/user.util", () => ({
      __esModule: true,
      isAdmin: () => false,
    }));

    const { handleGetGroupedFeed } = await import(
      "controllers/feed.controller"
    );
    await handleGetGroupedFeed(req, res);

    expect(status).toHaveBeenCalledWith(200);
    expect(getFeedFindOptionsWhere).toHaveBeenCalledWith(
      expect.objectContaining({ type: "dream" }),
      expect.objectContaining({ orphans: "only" }),
    );
  });
});
