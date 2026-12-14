import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RequestType, ResponseType } from "types/express.types";

describe("playlist.controller", () => {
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

  it("handleUpdatePlaylist enforces permission and updates displayedOwner for admins", async () => {
    const { req, res, json, status } = createReqRes();
    req.params.uuid = "p1";
    req.body = { name: "New Name", displayedOwner: 99 };

    const playlist = {
      id: 10,
      uuid: "p1",
      user: { id: 1 },
      thumbnail: "some-thumbnail.jpg", // Add thumbnail to avoid computePlaylistThumbnailRecursive call
    };
    const updatedPlaylist = {
      ...playlist,
      name: "New Name",
      displayedOwner: { id: 99 },
    };
    const playlistRepository = { update: vi.fn().mockResolvedValue({}) };
    const feedItemRepository = { update: vi.fn().mockResolvedValue({}) };
    const displayedOwnerUser = { id: 99 };
    const userRepository = {
      findOneBy: vi.fn().mockResolvedValue(displayedOwnerUser),
    };
    const findOnePlaylistMock = vi
      .fn()
      .mockResolvedValueOnce(playlist)
      .mockResolvedValueOnce(updatedPlaylist);

    vi.doMock("database/repositories", () => ({
      __esModule: true,
      playlistRepository,
      feedItemRepository,
      userRepository,
    }));

    vi.doMock("utils/playlist.util", () => ({
      __esModule: true,
      getPlaylistSelectedColumns: () => ({}),
      findOnePlaylist: findOnePlaylistMock,
      computePlaylistThumbnailRecursive: vi.fn(),
    }));
    vi.doMock("utils/responses.util", () => ({
      __esModule: true,
      jsonResponse: (p: unknown) => p,
      handleNotFound: vi.fn(),
      handleForbidden: vi.fn(),
      handleInternalServerError: vi.fn(),
    }));
    vi.doMock("utils/permissions.util", () => ({
      __esModule: true,
      canExecuteAction: () => true,
    }));
    vi.doMock("utils/user.util", () => ({
      __esModule: true,
      isAdmin: () => true,
    }));

    vi.doMock("utils/transform.util", () => ({
      __esModule: true,
      transformCurrentPlaylistWithSignedUrls: vi
        .fn()
        .mockResolvedValue(updatedPlaylist),
    }));
    vi.doMock("services/editor-project-playlist.service", () => ({
      __esModule: true,
      removeEditorProjectsForPlaylist: vi.fn().mockResolvedValue(0),
      renameEditorProjectsForPlaylist: vi.fn().mockResolvedValue(0),
    }));

    const { handleUpdatePlaylist } = await import(
      "controllers/playlist.controller"
    );
    await handleUpdatePlaylist(req, res);

    expect(userRepository.findOneBy).toHaveBeenCalledWith({ id: 99 });
    expect(feedItemRepository.update).toHaveBeenCalledWith(
      { playlistItem: { id: playlist.id } },
      { user: displayedOwnerUser },
    );
    expect(playlistRepository.update).toHaveBeenCalledWith(
      playlist.id,
      expect.objectContaining({ displayedOwner: displayedOwnerUser }),
    );
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ success: true }),
    );
  });

  /**
   * Regression: a partial `select` that names a real column but omits the
   * primary key makes TypeORM emit its DISTINCT pagination wrapper over
   * `distinctAlias.Playlist_id`, which was never selected. Postgres then
   * fails the query ("column distinctAlias.Playlist_id does not exist") and
   * the handler 500s on every request, including ones that should 404.
   * Every owner-action handler must select `id` alongside `userId`.
   */
  describe.each([
    ["handleDeletePlaylist", { uuid: "p1" }, {}],
    ["handleOrderPlaylist", { uuid: "p1" }, { order: [] }],
    ["handleRemovePlaylistItem", { uuid: "p1", itemId: 1 }, {}],
    ["handleAddPlaylistKeyframe", { uuid: "p1" }, { uuid: "k1" }],
    ["handleRemovePlaylistKeyframe", { uuid: "p1", playlistKeyframeId: 1 }, {}],
  ])("%s owner lookup", (handlerName, params, body) => {
    it("selects the playlist primary key alongside userId", async () => {
      const { req, res } = createReqRes();
      Object.assign(req.params, params);
      req.body = body;

      const findOne = vi.fn().mockResolvedValue(null);
      vi.doMock("database/repositories", () => ({
        __esModule: true,
        playlistRepository: { findOne },
      }));
      const handleNotFound = vi.fn();
      vi.doMock("utils/responses.util", () => ({
        __esModule: true,
        jsonResponse: (payload: unknown) => payload,
        handleNotFound,
        handleForbidden: vi.fn(),
        handleInternalServerError: vi.fn(),
      }));

      const controller = await import("controllers/playlist.controller");
      await (
        controller as unknown as Record<
          string,
          (r: RequestType, s: ResponseType) => Promise<unknown>
        >
      )[handlerName](req, res);

      expect(handleNotFound).toHaveBeenCalled();
      const select = findOne.mock.calls[0][0].select;
      expect(select).toEqual(expect.objectContaining({ id: true }));
      if ("userId" in select) {
        expect(select.userId).toBe(true);
      }
    });
  });
  describe("studio projects follow their playlist", () => {
    const mockPlaylistDeps = (
      playlist: Record<string, unknown>,
      updated: Record<string, unknown>,
    ) => {
      const playlistRepository = {
        update: vi.fn().mockResolvedValue({}),
        softRemove: vi.fn().mockResolvedValue(playlist),
        findOne: vi.fn().mockResolvedValue(playlist),
      };
      vi.doMock("database/repositories", () => ({
        __esModule: true,
        playlistRepository,
        feedItemRepository: { update: vi.fn().mockResolvedValue({}) },
        userRepository: { findOneBy: vi.fn() },
      }));
      vi.doMock("utils/playlist.util", () => ({
        __esModule: true,
        getPlaylistSelectedColumns: () => ({}),
        findOnePlaylist: vi
          .fn()
          .mockResolvedValueOnce(playlist)
          .mockResolvedValueOnce(updated),
        computePlaylistThumbnailRecursive: vi.fn(),
      }));
      vi.doMock("utils/responses.util", () => ({
        __esModule: true,
        jsonResponse: (payload: unknown) => payload,
        handleNotFound: vi.fn(),
        handleForbidden: vi.fn(),
        handleInternalServerError: vi.fn(),
      }));
      vi.doMock("utils/permissions.util", () => ({
        __esModule: true,
        canExecuteAction: () => true,
      }));
      vi.doMock("utils/user.util", () => ({
        __esModule: true,
        isAdmin: () => false,
      }));
      vi.doMock("utils/transform.util", () => ({
        __esModule: true,
        transformCurrentPlaylistWithSignedUrls: vi
          .fn()
          .mockResolvedValue(updated),
      }));
      return playlistRepository;
    };

    const mockEditorProjectService = () => {
      const removeEditorProjectsForPlaylist = vi.fn().mockResolvedValue(1);
      const renameEditorProjectsForPlaylist = vi.fn().mockResolvedValue(1);
      vi.doMock("services/editor-project-playlist.service", () => ({
        __esModule: true,
        removeEditorProjectsForPlaylist,
        renameEditorProjectsForPlaylist,
      }));
      return {
        removeEditorProjectsForPlaylist,
        renameEditorProjectsForPlaylist,
      };
    };

    it("removes the studio project when its playlist is deleted", async () => {
      const { req, res } = createReqRes();
      req.params.uuid = "p1";
      const playlist = { id: 10, uuid: "p1", user: { id: 1 } };
      mockPlaylistDeps(playlist, playlist);
      const service = mockEditorProjectService();

      const { handleDeletePlaylist } = await import(
        "controllers/playlist.controller"
      );
      await handleDeletePlaylist(req, res);

      expect(service.removeEditorProjectsForPlaylist).toHaveBeenCalledWith(10);
    });

    it("renames the studio project when its playlist is renamed", async () => {
      const { req, res } = createReqRes();
      req.params.uuid = "p1";
      req.body = { name: "Renamed" };
      const playlist = {
        id: 10,
        uuid: "p1",
        user: { id: 1 },
        name: "Before",
        thumbnail: "t.jpg",
      };
      mockPlaylistDeps(playlist, { ...playlist, name: "Renamed" });
      const service = mockEditorProjectService();

      const { handleUpdatePlaylist } = await import(
        "controllers/playlist.controller"
      );
      await handleUpdatePlaylist(req, res);

      expect(service.renameEditorProjectsForPlaylist).toHaveBeenCalledWith(
        10,
        "Renamed",
      );
    });

    it("leaves the studio project alone when the name did not change", async () => {
      const { req, res } = createReqRes();
      req.params.uuid = "p1";
      req.body = { name: "Same", description: "new words" };
      const playlist = {
        id: 10,
        uuid: "p1",
        user: { id: 1 },
        name: "Same",
        thumbnail: "t.jpg",
      };
      mockPlaylistDeps(playlist, playlist);
      const service = mockEditorProjectService();

      const { handleUpdatePlaylist } = await import(
        "controllers/playlist.controller"
      );
      await handleUpdatePlaylist(req, res);

      expect(service.renameEditorProjectsForPlaylist).not.toHaveBeenCalled();
    });
  });
});
