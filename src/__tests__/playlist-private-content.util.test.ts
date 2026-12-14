import { describe, expect, it, vi } from "vitest";
import type { PlaylistItem } from "entities";

vi.mock("database/app-data-source", () => ({
  __esModule: true,
  default: { getRepository: () => ({}) },
}));

const dreamItem = (userId: number, hidden = false) =>
  ({
    dreamItem: { userId, hidden, original_video: "key.mp4" },
  }) as unknown as PlaylistItem;

const load = async () =>
  (await import("utils/playlist.util")).hidePrivateItemContent;

describe("hidePrivateItemContent", () => {
  it("removes the original video of dreams the viewer does not own", async () => {
    const hide = await load();
    const [own, other] = hide([dreamItem(1), dreamItem(2)], { userId: 1 });

    expect(own.dreamItem?.original_video).toBe("key.mp4");
    expect(other.dreamItem).not.toHaveProperty("original_video");
  });

  it("leaves everything for an admin", async () => {
    const hide = await load();
    const [other] = hide([dreamItem(2, true)], { userId: 1, isAdmin: true });

    expect(other.dreamItem?.original_video).toBe("key.mp4");
  });

  it("drops hidden items of a nested playlist and cleans the rest", async () => {
    const hide = await load();
    const nested = {
      playlistItem: {
        userId: 2,
        hidden: false,
        items: [dreamItem(2, true), dreamItem(2), dreamItem(1, true)],
      },
    } as unknown as PlaylistItem;

    const [result] = hide([nested], { userId: 1 });
    const items = result.playlistItem?.items ?? [];

    expect(items).toHaveLength(2);
    expect(items[0].dreamItem).not.toHaveProperty("original_video");
    expect(items[1].dreamItem?.original_video).toBe("key.mp4");
  });
});
