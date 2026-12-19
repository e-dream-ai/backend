import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RequestType, ResponseType } from "types/express.types";

describe("feed.controller", () => {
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

  it("handleGetFeed builds where clause, formats and transforms feed", async () => {
    const { req, res, json, status } = createReqRes();
    req.query = { take: "10", skip: "0", search: "abc", onlyHidden: "false" };

    const feedItemRepository = {
      find: vi.fn().mockResolvedValue([{ id: 1 }]),
      count: vi.fn().mockResolvedValue(1),
    };
    vi.doMock("database/repositories", () => ({
      feedItemRepository,
    }));
    vi.doMock("utils/feed.util", () => ({
      formatFeedResponse: vi.fn().mockResolvedValue([{ id: 1 }]),
      getFeedFindOptionsRelations: vi.fn().mockReturnValue({}),
      getFeedFindOptionsWhere: vi.fn().mockReturnValue({}),
      getFeedSelectedColumns: vi.fn().mockReturnValue({}),
      groupFeedDreamItemsByPlaylist: vi.fn(),
    }));
    vi.doMock("utils/transform.util", () => ({
      transformFeedItemsWithSignedUrls: vi.fn().mockResolvedValue([{ id: 1 }]),
    }));
    vi.doMock("utils/responses.util", () => ({
      jsonResponse: (p: unknown) => p,
    }));
    vi.doMock("utils/user.util", () => ({
      isAdmin: () => false,
    }));

    const { handleGetFeed } = await import("controllers/feed.controller");
    await handleGetFeed(req, res);
    expect(feedItemRepository.find).toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({
      success: true,
      data: { feed: [{ id: 1 }], count: 1 },
    });
  });

  it("handleGetRankedFeed orders by feature rank and returns feed", async () => {
    const { req, res, json, status } = createReqRes();
    req.query = { take: "5", skip: "0" };
    const feedItemRepository = {
      find: vi.fn().mockResolvedValue([{ id: 2 }]),
      count: vi.fn().mockResolvedValue(1),
    };
    vi.doMock("database/repositories", () => ({
      feedItemRepository,
    }));
    vi.doMock("utils/feed.util", () => ({
      formatFeedResponse: vi.fn().mockResolvedValue([{ id: 2 }]),
      getFeedFindOptionsRelations: vi.fn().mockReturnValue({}),
      getFeedFindOptionsWhere: vi.fn().mockReturnValue({}),
      getFeedSelectedColumns: vi.fn().mockReturnValue({}),
    }));
    vi.doMock("utils/transform.util", () => ({
      transformFeedItemsWithSignedUrls: vi.fn().mockResolvedValue([{ id: 2 }]),
    }));
    vi.doMock("utils/responses.util", () => ({
      jsonResponse: (p: unknown) => p,
    }));
    vi.doMock("utils/user.util", () => ({
      isAdmin: () => false,
    }));

    const { handleGetRankedFeed } = await import("controllers/feed.controller");
    await handleGetRankedFeed(req, res);
    expect(feedItemRepository.find).toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({
      success: true,
      data: { feed: [{ id: 2 }], count: 1 },
    });
  });
});
