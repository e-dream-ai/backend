import { randomUUID } from "crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, resetFakes, startTestApi, stopTestApi } from "./integration/api";
import {
  Actor,
  createActor,
  createAdmin,
  createDream,
  createEditorProject,
  createFeedItem,
  createKeyframe,
  createPlaylist,
  fillPlaylist,
  storedDream,
  storedItems,
  storedKeyframes,
  storedPlaylist,
} from "./integration/factories";
import {
  jobsForDream,
  pendingJobsForDream,
  queueState,
  r2Commands,
} from "./integration/fakes";
import {
  dreamRepository,
  editorProjectRepository,
  feedItemRepository,
} from "database/repositories";
import { Dream, Playlist } from "entities";
import { ROLES } from "constants/role.constants";
import { DreamMediaType, DreamStatusType } from "types/dream.types";
import { QUEUE_FAILURE_MESSAGE } from "utils/dream.util";

/** 1x1 PNG */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

type Item = {
  id: number;
  order: number;
  dreamItem?: Record<string, unknown> | null;
  playlistItem?: (Record<string, unknown> & { items: Item[] }) | null;
};

let owner: Actor;
let stranger: Actor;
let adult: Actor;
let admin: Actor;

beforeAll(startTestApi);
afterAll(stopTestApi);

beforeEach(async () => {
  resetFakes();
  [owner, stranger, adult, admin] = await Promise.all([
    createActor(),
    createActor(),
    createActor(ROLES.USER_GROUP, { nsfw: true }),
    createAdmin(),
  ]);
});

const contentNames = (items: Item[]) =>
  items.map((item) => (item.dreamItem ?? item.playlistItem)?.name);

const storedOrder = async (playlist: Playlist) =>
  (await storedItems(playlist)).map((item) => [
    (item.dreamItem ?? item.playlistItem)?.name,
    item.order,
  ]);

const createNamedDreams = (names: string[], actor = owner) =>
  Promise.all(names.map((name) => createDream(actor, { name })));

describe("who may change a playlist", () => {
  // ae93a3a: the first five lookups did not select the primary key, so Postgres
  // refused the query and every request got a 500.
  it.each([
    ["delete", "", undefined],
    ["put", "/order", { order: [] }],
    ["delete", "/remove-item/1", undefined],
    ["post", "/keyframe", { uuid: randomUUID() }],
    ["delete", "/keyframe/1", undefined],
    ["put", "", { name: "stolen" }],
    ["put", "/thumbnail", undefined],
    ["post", "/run", undefined],
    ["post", "/run/preview", {}],
    ["post", "/cancel", undefined],
  ] as const)(
    "refuses %s /playlist/:uuid%s to others, and answers 404 without a playlist",
    async (method, path, body) => {
      const playlist = await createPlaylist(owner);
      const before = await storedPlaylist(playlist.uuid);
      const send = (uuid: string) => {
        const url = `/playlist/${uuid}${path}`;
        return as(stranger)[method](url).send(body);
      };

      await send(playlist.uuid).expect(403);
      await send(randomUUID()).expect(404);

      expect(await storedPlaylist(playlist.uuid)).toEqual(before);
    },
  );

  it("does not let a plain user run a playlist", async () => {
    const playlist = await createPlaylist(adult);

    for (const path of ["/run", "/run/preview", "/cancel"]) {
      await as(adult).post(`/playlist/${playlist.uuid}${path}`).expect(403);
    }
  });
});

describe("who may see a playlist", () => {
  const routes = ["", "/items", "/playback-items", "/keyframes", "/references"];

  it.each(routes)(
    "hides GET /playlist/:uuid%s of a hidden playlist",
    async (path) => {
      const playlist = await createPlaylist(owner, { hidden: true });
      const route = `/playlist/${playlist.uuid}${path}`;

      await as(stranger).get(route).expect(404);
      await as(owner).get(route).expect(200);
      await as(admin).get(route).expect(200);
      await as(owner).get(`/playlist/${randomUUID()}${path}`).expect(404);
    },
  );

  it.each(["", "/keyframes", "/references"])(
    "shows GET /playlist/:uuid%s of an nsfw playlist to those who allow nsfw",
    async (path) => {
      const playlist = await createPlaylist(owner, { nsfw: true });
      const route = `/playlist/${playlist.uuid}${path}`;

      await as(stranger).get(route).expect(404);
      await as(adult).get(route).expect(200);
      await as(owner).get(route).expect(200);
    },
  );

  // badd1bb: the list had every playlist of the user.
  it("leaves hidden and nsfw playlists of someone else out of the list", async () => {
    await createPlaylist(owner, { name: "public" });
    await createPlaylist(owner, { name: "hidden", hidden: true });
    await createPlaylist(owner, { name: "nsfw", nsfw: true });
    const list = async (actor: Actor, query = "") => {
      const { body } = await as(actor)
        .get(`/playlist?userUUID=${owner.user.uuid}${query}`)
        .expect(200);
      const names = body.data.playlists.map(
        (row: { name: string }) => row.name,
      );
      expect(body.data.count).toBe(names.length);
      return names.sort();
    };

    expect(await list(stranger)).toEqual(["public"]);
    expect(await list(adult)).toEqual(["nsfw", "public"]);
    expect(await list(owner)).toEqual(["hidden", "nsfw", "public"]);
    expect(await list(admin)).toEqual(["hidden", "nsfw", "public"]);
    expect(await list(stranger, "&search=hid")).toEqual([]);
    expect(await list(owner, "&search=HID")).toEqual(["hidden"]);
  });

  it("lists only the parent playlists that the viewer may see", async () => {
    const child = await createPlaylist(owner);
    for (const fields of [
      { name: "public" },
      { name: "hidden", hidden: true },
      { name: "nsfw", nsfw: true },
    ]) {
      await fillPlaylist(await createPlaylist(owner, fields), [child]);
    }
    const parents = async (actor: Actor) =>
      (
        await as(actor).get(`/playlist/${child.uuid}/references`).expect(200)
      ).body.data.references
        .map((row: { playlist: { name: string } }) => row.playlist.name)
        .sort();

    expect(await parents(stranger)).toEqual(["public"]);
    expect(await parents(adult)).toEqual(["nsfw", "public"]);
    expect(await parents(owner)).toEqual(["hidden", "nsfw", "public"]);
  });
});

describe("GET /playlist/:uuid", () => {
  const read = async (playlist: Playlist, actor: Actor) =>
    (await as(actor).get(`/playlist/${playlist.uuid}`).expect(200)).body.data
      .playlist;

  // c7a8852: a playlist without the nsfw flag could show an nsfw thumbnail.
  it("never uses an nsfw thumbnail for a playlist that is not nsfw", async () => {
    const nsfw = await createDream(owner, {
      nsfw: true,
      thumbnail: "nsfw.jpg",
    });
    const safe = await createDream(owner, { thumbnail: "safe.jpg" });
    const mixed = await createPlaylist(owner);
    await fillPlaylist(mixed, [nsfw, safe]);
    const marked = await createPlaylist(owner, { nsfw: true });
    await fillPlaylist(marked, [nsfw, safe]);

    expect((await read(mixed, adult)).thumbnail).toContain("safe.jpg");
    expect((await read(marked, adult)).thumbnail).toContain("nsfw.jpg");
  });

  it("finds a thumbnail in a nested playlist, also when they contain each other", async () => {
    const dream = await createDream(owner, { thumbnail: "deep.jpg" });
    const outer = await createPlaylist(owner);
    const inner = await createPlaylist(owner);
    await fillPlaylist(outer, [inner]);
    await fillPlaylist(inner, [outer, dream]);

    expect((await read(outer, stranger)).thumbnail).toContain("deep.jpg");
  });

  it("counts the dreams that the viewer may see", async () => {
    const playlist = await createPlaylist(owner);
    await fillPlaylist(playlist, [
      await createDream(owner),
      await createDream(owner, { hidden: true }),
    ]);

    expect((await read(playlist, owner)).totalDreamCount).toBe(2);
    expect((await read(playlist, stranger)).totalDreamCount).toBe(1);
  });

  it("shows only the public fields of the owner, and the rank to admins", async () => {
    const playlist = await createPlaylist(owner, { featureRank: 3 });

    const seen = await read(playlist, stranger);

    expect(seen.user.uuid).toBe(owner.user.uuid);
    for (const field of ["email", "cognitoId", "workOSId", "quota"]) {
      expect(seen.user).not.toHaveProperty(field);
    }
    expect(seen).not.toHaveProperty("featureRank");
    expect((await read(playlist, admin)).featureRank).toBe(3);
  });
});

describe("GET /playlist/:uuid/items", () => {
  const read = async (playlist: Playlist, actor: Actor, query = "") =>
    (
      await as(actor)
        .get(`/playlist/${playlist.uuid}/items${query}`)
        .expect(200)
    ).body.data as { items: Item[]; totalCount: number };

  it("pages, searches and sorts", async () => {
    const playlist = await createPlaylist(owner);
    await fillPlaylist(
      playlist,
      await createNamedDreams(["red", "100%", "blue", "dark red"]),
    );
    const names = async (query: string) =>
      contentNames((await read(playlist, owner, query)).items);

    expect(await names("")).toEqual(["red", "100%", "blue", "dark red"]);
    expect(await names("?take=2&skip=1")).toEqual(["100%", "blue"]);
    expect(await names("?order=desc&take=1")).toEqual(["dark red"]);
    expect(await names("?search=RED")).toEqual(["red", "dark red"]);
    expect(await names("?search=%25")).toEqual(["100%"]);
    expect((await read(playlist, owner, "?take=1")).totalCount).toBe(4);
  });

  it("leaves out what the viewer may not see, also in nested playlists", async () => {
    const dreams = [
      await createDream(owner, { name: "public" }),
      await createDream(owner, { name: "hidden", hidden: true }),
      await createDream(owner, { name: "nsfw", nsfw: true }),
    ];
    const nested = await createPlaylist(owner, { name: "nested" });
    await fillPlaylist(nested, dreams);
    const playlist = await createPlaylist(owner);
    await fillPlaylist(playlist, [...dreams, nested]);
    const names = async (actor: Actor) => {
      const { items } = await read(playlist, actor);
      const inner = items.find((item) => item.playlistItem)!.playlistItem!;
      return [contentNames(items), contentNames(inner.items)];
    };

    expect(await names(stranger)).toEqual([["public", "nested"], ["public"]]);
    expect(await names(adult)).toEqual([
      ["public", "nsfw", "nested"],
      ["public", "nsfw"],
    ]);
  });

  // 6cc9c58: everyone got the original video of every dream.
  it("gives the original video of a dream to its owner only", async () => {
    const dreams = [
      await createDream(owner, { original_video: "a.mp4" }),
      await createDream(stranger, { original_video: "b.mp4" }),
    ];
    const nested = await createPlaylist(owner);
    await fillPlaylist(nested, dreams);
    const playlist = await createPlaylist(owner);
    await fillPlaylist(playlist, [...dreams, nested]);
    const originals = async (actor: Actor) => {
      const { items } = await read(playlist, actor);
      return [...items, ...items[2].playlistItem!.items]
        .filter((item) => item.dreamItem)
        .map((item) => Boolean(item.dreamItem!.original_video));
    };

    expect(await originals(owner)).toEqual([true, false, true, false]);
    expect(await originals(stranger)).toEqual([false, true, false, true]);
    expect(await originals(adult)).toEqual([false, false, false, false]);
    expect(await originals(admin)).toEqual([true, true, true, true]);
  });

  // f331e45: the items had no progress.
  it("adds progress to unfinished dreams and nested playlists", async () => {
    const queued = await createDream(owner, { status: DreamStatusType.QUEUE });
    const nested = await createPlaylist(owner);
    await fillPlaylist(nested, [queued, await createDream(owner)]);
    const playlist = await createPlaylist(owner);
    await fillPlaylist(playlist, [queued, nested]);

    const { items } = await read(playlist, owner);

    expect(items[0].dreamItem!.jobProgress).toMatchObject({
      status: "IN_QUEUE",
    });
    expect(items[1].playlistItem!.progress).toMatchObject({
      total: 2,
      queued: 1,
      completed: 1,
    });
  });
});

describe("GET /playlist/:uuid/playback-items", () => {
  // cc61627: the player got unsigned keys, which it can not open.
  it("gives signed URLs of the videos that the viewer can play, in order", async () => {
    const [start, end] = [
      await createKeyframe(owner),
      await createKeyframe(owner),
    ];
    const contents = [
      await createDream(owner, { name: "second", video: "2.mp4" }),
      await createDream(owner, {
        name: "first",
        video: "1.mp4",
        thumbnail: "1.jpg",
        startKeyframe: start,
        endKeyframe: end,
      }),
      await createDream(owner, { name: "hidden", hidden: true }),
      await createDream(owner, { name: "nsfw", nsfw: true }),
      await createDream(owner, {
        name: "queued",
        status: DreamStatusType.QUEUE,
      }),
      await createDream(owner, {
        name: "image",
        mediaType: DreamMediaType.IMAGE,
      }),
    ];
    const playlist = await createPlaylist(owner);
    const items = await fillPlaylist(playlist, contents);
    await as(owner)
      .put(`/playlist/${playlist.uuid}/order`)
      .send({ order: [{ id: items[1].id, order: -1 }] })
      .expect(200);
    const read = async (actor: Actor): Promise<Item[]> =>
      (
        await as(actor)
          .get(`/playlist/${playlist.uuid}/playback-items`)
          .expect(200)
      ).body.data.items;

    const seen = await read(stranger);

    expect(contentNames(seen)).toEqual(["first", "second"]);
    expect(seen[0].dreamItem).toMatchObject({
      video: expect.stringContaining("1.mp4?sig="),
      thumbnail: expect.stringContaining("1.jpg?sig="),
      startKeyframe: { uuid: start.uuid },
      endKeyframe: { uuid: end.uuid },
    });
    expect(contentNames(await read(owner))).toEqual([
      "first",
      "second",
      "hidden",
      "nsfw",
    ]);
  });
});

describe("POST /playlist", () => {
  // 79f5e8c: the response had every column of the user.
  it("creates a playlist with a feed item, without private user fields", async () => {
    const { body } = await as(owner)
      .post("/playlist")
      .send({ name: "new", loops: 2, transitionTime: 1.5, prompt: { a: 1 } })
      .expect(201);

    const { playlist } = body.data;
    expect(playlist.user.uuid).toBe(owner.user.uuid);
    for (const field of ["email", "providerCreditsUsd", "dailyQuotaUsd"]) {
      expect(playlist.user).not.toHaveProperty(field);
    }
    const stored = await storedPlaylist(playlist.uuid);
    expect(stored).toMatchObject({
      name: "new",
      loops: 2,
      transitionTime: 1.5,
      userId: owner.user.id,
      hidden: false,
      nsfw: false,
    });
    expect(
      await feedItemRepository.countBy({
        playlistItem: { id: stored.id },
        user: { id: owner.user.id },
      }),
    ).toBe(1);
  });

  it("lets only an admin create a hidden playlist", async () => {
    const send = (actor: Actor) =>
      as(actor).post("/playlist").send({ name: "new", hidden: true });

    await send(owner).expect(400);
    expect((await send(admin).expect(201)).body.data.playlist.hidden).toBe(
      true,
    );
  });
});

describe("PUT /playlist/:uuid", () => {
  const update = (playlist: Playlist, body: object, actor = owner) =>
    as(actor).put(`/playlist/${playlist.uuid}`).send(body);

  // 4bb6eb7: the studio project kept the old name.
  it("renames the studio project together with the playlist", async () => {
    const playlist = await createPlaylist(owner, { description: "keep me" });
    const other = await createPlaylist(owner);
    const project = await createEditorProject(owner, playlist);
    const otherProject = await createEditorProject(owner, other);

    await update(playlist, { name: "renamed" }).expect(200);

    expect(await storedPlaylist(playlist.uuid)).toMatchObject({
      name: "renamed",
      description: "keep me",
    });
    const nameOf = async (id: number) =>
      (await editorProjectRepository.findOneByOrFail({ id })).name;
    expect(await nameOf(project.id)).toBe("renamed");
    expect(await nameOf(otherProject.id)).toBe("a playlist");
  });

  it("keeps admin fields away from the owner", async () => {
    const playlist = await createPlaylist(owner);
    const name = "ok";

    await update(playlist, { name, hidden: true }).expect(400);
    await update(playlist, { name, user: stranger.user.uuid }).expect(400);
    const { body } = await update(playlist, { name, featureRank: 9 }).expect(
      200,
    );

    expect(body.data.playlist).not.toHaveProperty("featureRank");
    expect(await storedPlaylist(playlist.uuid)).toMatchObject({
      name,
      userId: owner.user.id,
      hidden: false,
      featureRank: 0,
    });
  });

  it("lets an admin move the playlist and its feed item to another user", async () => {
    const playlist = await createPlaylist(owner);
    const feedItem = await createFeedItem(owner, playlist);
    const name = "moved";

    await update(playlist, { name, user: randomUUID() }, admin).expect(404);
    await update(playlist, { name, user: stranger.user.uuid }, admin).expect(
      200,
    );

    expect((await storedPlaylist(playlist.uuid)).userId).toBe(stranger.user.id);
    expect(
      await feedItemRepository.countBy({
        id: feedItem.id,
        user: { id: stranger.user.id },
      }),
    ).toBe(1);
  });

  it("replaces and removes the thumbnail", async () => {
    const playlist = await createPlaylist(owner);
    const route = `/playlist/${playlist.uuid}/thumbnail`;

    await as(owner).put(route).attach("file", PNG, "new.png").expect(200);

    const { thumbnail } = await storedPlaylist(playlist.uuid);
    expect(thumbnail).toMatch(/\.png$/);
    expect(r2Commands("PutObjectCommand")).toMatchObject([{ Key: thumbnail }]);

    await as(owner).put(route).expect(200);
    expect((await storedPlaylist(playlist.uuid)).thumbnail).toBeNull();
  });
});

describe("DELETE /playlist/:uuid", () => {
  // 4bb6eb7: the studio project stayed behind without its playlist.
  it("deletes its feed item, studio project and place in other playlists, but no dreams", async () => {
    const dream = await createDream(owner);
    const playlist = await createPlaylist(owner);
    await fillPlaylist(playlist, [dream]);
    const parent = await createPlaylist(stranger);
    await fillPlaylist(parent, [playlist]);
    const feedItem = await createFeedItem(owner, playlist);
    const project = await createEditorProject(owner, playlist);

    await as(owner).delete(`/playlist/${playlist.uuid}`).expect(200);

    await as(owner).get(`/playlist/${playlist.uuid}`).expect(404);
    expect((await storedPlaylist(playlist.uuid)).deleted_at).not.toBeNull();
    expect(await storedItems(parent)).toEqual([]);
    expect(await feedItemRepository.findOneBy({ id: feedItem.id })).toBeNull();
    expect(
      await editorProjectRepository.findOneBy({ id: project.id }),
    ).toBeNull();
    expect((await storedDream(dream.uuid)).deleted_at).toBeNull();
  });
});

describe("playlist items", () => {
  const entry = (content: Dream | Playlist) => ({
    type: content instanceof Dream ? "dream" : "playlist",
    uuid: content.uuid,
  });
  const add = (playlist: Playlist, content: Dream | Playlist, actor = owner) =>
    as(actor).put(`/playlist/${playlist.uuid}/add-item`).send(entry(content));
  const addAll = (playlist: Playlist, contents: (Dream | Playlist)[]) =>
    as(owner)
      .post(`/playlist/${playlist.uuid}/items`)
      .send({ items: contents.map(entry) });

  it("adds dreams and playlists at the end", async () => {
    const playlist = await createPlaylist(owner);
    const [a, b] = await createNamedDreams(["a", "b"]);
    const nested = await createPlaylist(stranger, { name: "nested" });
    await fillPlaylist(playlist, [a]);

    const { body } = await add(playlist, b).expect(201);
    await add(playlist, nested).expect(201);

    expect(body.data.playlistItem).toMatchObject({ type: "dream", order: 1 });
    expect(await storedOrder(playlist)).toEqual([
      ["a", 0],
      ["b", 1],
      ["nested", 2],
    ]);
  });

  it("refuses a duplicate, itself, and what the user may not see", async () => {
    const playlist = await createPlaylist(owner);
    const [dream] = await createNamedDreams(["a"]);
    await fillPlaylist(playlist, [dream]);
    const hidden = await createDream(stranger, { hidden: true });

    await add(playlist, dream).expect(409);
    await add(playlist, playlist).expect(403);
    await add(playlist, hidden).expect(404);
    await add(playlist, await createDream(stranger), stranger).expect(403);

    expect(await storedOrder(playlist)).toEqual([["a", 0]]);
  });

  // 427c38c: a batch is one transaction.
  it("adds a batch completely or not at all", async () => {
    const playlist = await createPlaylist(owner);
    const [a, b, c] = await createNamedDreams(["a", "b", "c"]);
    const hidden = await createDream(stranger, { hidden: true });
    await fillPlaylist(playlist, [a]);

    await addAll(playlist, [b, hidden]).expect(404);
    await addAll(playlist, [b, a]).expect(409);
    await addAll(playlist, [b, b]).expect(409);
    expect(await storedOrder(playlist)).toEqual([["a", 0]]);

    const { body } = await addAll(playlist, [c, b]).expect(201);
    expect(body.data.added).toBe(2);
    expect(await storedOrder(playlist)).toEqual([
      ["a", 0],
      ["c", 1],
      ["b", 2],
    ]);
  });

  it("gives every item its own place when they are added at the same moment", async () => {
    const playlist = await createPlaylist(owner);
    const dreams = await createNamedDreams(["a", "b", "c", "d"]);

    await Promise.all(dreams.map((dream) => add(playlist, dream).expect(201)));

    const orders = (await storedItems(playlist)).map((item) => item.order);
    expect(orders).toEqual([0, 1, 2, 3]);
  });

  it("closes the gap when an item is removed", async () => {
    const playlist = await createPlaylist(owner);
    const items = await fillPlaylist(
      playlist,
      await createNamedDreams(["a", "b", "c"]),
    );
    const other = await createPlaylist(owner);
    const [foreign] = await fillPlaylist(other, await createNamedDreams(["x"]));
    const route = `/playlist/${playlist.uuid}/remove-item`;

    await as(owner).delete(`${route}/${foreign.id}`).expect(404);
    await as(owner).delete(`${route}/${items[0].id}`).expect(200);

    expect(await storedOrder(playlist)).toEqual([
      ["b", 0],
      ["c", 1],
    ]);
    expect(await storedOrder(other)).toEqual([["x", 0]]);
  });

  // 63b68ec: a new order also replaced the keyframes of the dreams.
  it("changes the order and leaves the keyframes and other playlists alone", async () => {
    const [start, end] = [
      await createKeyframe(owner),
      await createKeyframe(owner),
    ];
    const a = await createDream(owner, { name: "a", endKeyframe: start });
    const b = await createDream(owner, {
      name: "b",
      startKeyframe: start,
      endKeyframe: end,
    });
    const playlist = await createPlaylist(owner);
    const items = await fillPlaylist(playlist, [a, b]);
    const other = await createPlaylist(stranger);
    const [foreign] = await fillPlaylist(other, [a]);

    const { body } = await as(owner)
      .put(`/playlist/${playlist.uuid}/order`)
      .send({
        order: [
          { id: items[1].id, order: 0 },
          { id: items[0].id, order: 1 },
          { id: foreign.id, order: 7 },
        ],
      })
      .expect(200);

    expect(contentNames(body.data.items)).toEqual(["b", "a"]);
    expect(await storedOrder(playlist)).toEqual([
      ["b", 0],
      ["a", 1],
    ]);
    expect(await storedOrder(other)).toEqual([["a", 0]]);
    const [storedA, storedB] = [
      await storedDream(a.uuid),
      await storedDream(b.uuid),
    ];
    expect(storedA.startKeyframe).toBeNull();
    expect(storedA.endKeyframe?.uuid).toBe(start.uuid);
    expect(storedB.startKeyframe?.uuid).toBe(start.uuid);
    expect(storedB.endKeyframe?.uuid).toBe(end.uuid);
  });
});

describe("playlist keyframes", () => {
  it("adds, lists and removes keyframes in order", async () => {
    const playlist = await createPlaylist(owner);
    const route = `/playlist/${playlist.uuid}/keyframe`;
    const ids: number[] = [];
    for (const name of ["a", "b", "c"]) {
      const { uuid } = await createKeyframe(owner, name);
      const { body } = await as(owner).post(route).send({ uuid }).expect(201);
      ids.push(body.data.playlistKeyframe.id);
      await as(owner).post(route).send({ uuid }).expect(409);
    }
    await as(owner).post(route).send({ uuid: randomUUID() }).expect(404);

    await as(owner).delete(`${route}/${ids[0]}`).expect(200);
    await as(owner).delete(`${route}/${ids[0]}`).expect(404);

    expect(
      (await storedKeyframes(playlist)).map((row) => [
        row.keyframe.name,
        row.order,
      ]),
    ).toEqual([
      ["b", 0],
      ["c", 1],
    ]);
    const { body } = await as(stranger)
      .get(`/playlist/${playlist.uuid}/keyframes`)
      .expect(200);
    expect(body.data.totalCount).toBe(2);
  });
});

describe("enhance playlists", () => {
  let source: Playlist;
  let sourceDreams: Dream[];
  let playlist: Playlist;

  const promptFor = (from: Playlist, upscale = 2) => ({
    infinidream_algorithm: "enhance_playlist",
    source_playlist_uuid: from.uuid,
    params: { upscale_factor: upscale },
  });
  const run = async (path = "/run", body?: object) =>
    (
      await as(owner)
        .post(`/playlist/${playlist.uuid}${path}`)
        .send(body)
        .expect(200)
    ).body.data.result;
  const changeScale = (upscale: number) =>
    as(owner)
      .put(`/playlist/${playlist.uuid}`)
      .send({ name: "enhanced", prompt: promptFor(source, upscale) })
      .expect(200);
  const enhancedDreams = async () =>
    (await storedItems(playlist)).map((item) => item.dreamItem!);
  const setStatus = (dreams: Dream[], status: DreamStatusType) =>
    Promise.all(dreams.map(({ id }) => dreamRepository.update(id, { status })));

  beforeEach(async () => {
    sourceDreams = await createNamedDreams(["a", "b"]);
    source = await createPlaylist(owner);
    await fillPlaylist(source, sourceDreams);
    playlist = await createPlaylist(owner, { prompt: promptFor(source) });
  });

  it("makes and queues one enhanced dream for each finished source", async () => {
    const unfinished = await createDream(owner, {
      status: DreamStatusType.QUEUE,
    });
    const [item] = await fillPlaylist(source, [unfinished]);
    await as(owner)
      .put(`/playlist/${source.uuid}/order`)
      .send({ order: [{ id: item.id, order: 2 }] })
      .expect(200);

    expect(await run()).toMatchObject({
      created: 2,
      skipped: 1,
      hasWork: true,
    });

    expect(await storedOrder(playlist)).toEqual([
      ["a (enhance)", 0],
      ["b (enhance)", 1],
    ]);
    for (const [index, dream] of (await enhancedDreams()).entries()) {
      expect(dream).toMatchObject({ status: "queue", userId: owner.user.id });
      const queued = jobsForDream(dream.uuid);
      expect(queued).toHaveLength(1);
      expect(queued[0].data).toMatchObject({
        video_uuid: sourceDreams[index].uuid,
        upscale_factor: 2,
      });
    }
  });

  it("previews a run, also with other settings, without changing anything", async () => {
    expect(await run("/run/preview", {})).toMatchObject({ created: 2 });
    expect(await storedItems(playlist)).toEqual([]);

    await run();
    const before = await enhancedDreams();

    expect(await run("/run/preview", {})).toMatchObject({
      kept: 2,
      hasWork: false,
    });
    expect(
      await run("/run/preview", { params: { upscale_factor: 4 } }),
    ).toMatchObject({ created: 2, replaced: 2, cancelled: 2 });
    expect(await enhancedDreams()).toEqual(before);
  });

  // c4411e1: two runs at once made every enhanced dream twice.
  it("does the work once when it is run twice at the same moment", async () => {
    const results = await Promise.all([run(), run()]);

    expect(results.map((result) => result.created).sort()).toEqual([0, 2]);
    const dreams = await enhancedDreams();
    expect(dreams).toHaveLength(2);
    for (const { uuid } of dreams) expect(jobsForDream(uuid)).toHaveLength(1);
  });

  // 25e5452: a run with other settings kept the dreams of the old settings.
  it("replaces dreams made with other settings and stops their jobs", async () => {
    await run();
    const old = await enhancedDreams();

    await changeScale(4);
    expect(await run()).toMatchObject({
      created: 2,
      replaced: 2,
      cancelled: 2,
    });

    for (const { uuid } of old) {
      expect((await storedDream(uuid)).status).toBe("failed");
      expect(pendingJobsForDream(uuid)).toEqual([]);
    }
    const current = await enhancedDreams();
    expect(current).toHaveLength(2);
    expect(jobsForDream(current[0].uuid)[0].data.upscale_factor).toBe(4);
  });

  // 25e5452: going back to earlier settings rendered everything again.
  it("uses finished dreams again when the settings go back", async () => {
    await run();
    const first = await enhancedDreams();
    await setStatus(first, DreamStatusType.PROCESSED);
    await changeScale(4);
    await run();

    await changeScale(2);
    expect(await run()).toMatchObject({ created: 0, reused: 2, replaced: 2 });

    expect((await enhancedDreams()).map((dream) => dream.uuid)).toEqual(
      first.map((dream) => dream.uuid),
    );
    expect(jobsForDream(first[0].uuid)).toHaveLength(1);
  });

  it("queues failed dreams again and drops those without a source", async () => {
    await run();
    const [a] = await enhancedDreams();
    await setStatus([a], DreamStatusType.FAILED);
    const [, sourceB] = await storedItems(source);
    await as(owner)
      .delete(`/playlist/${source.uuid}/remove-item/${sourceB.id}`)
      .expect(200);

    expect(await run()).toMatchObject({ requeued: 1, removed: 1, created: 0 });

    expect((await enhancedDreams()).map((dream) => dream.uuid)).toEqual([
      a.uuid,
    ]);
    expect((await storedDream(a.uuid)).status).toBe("queue");
    expect(jobsForDream(a.uuid)).toHaveLength(2);
  });

  it("links the enhanced dreams with copies of the source keyframes", async () => {
    const shared = await createKeyframe(owner, "shared");
    await dreamRepository.update(sourceDreams[0].id, { endKeyframe: shared });
    await dreamRepository.update(sourceDreams[1].id, { startKeyframe: shared });

    expect(await run()).toMatchObject({ linked: 2 });

    const [a, b] = await Promise.all(
      (await enhancedDreams()).map((dream) => storedDream(dream.uuid)),
    );
    expect(a.endKeyframe?.name).toBe("shared");
    expect(a.endKeyframe?.uuid).not.toBe(shared.uuid);
    expect(b.startKeyframe?.uuid).toBe(a.endKeyframe?.uuid);
  });

  it("fails the dreams when their jobs can not be queued", async () => {
    queueState.failing = true;

    await run();

    for (const dream of await enhancedDreams()) {
      expect(dream).toMatchObject({
        status: "failed",
        error: QUEUE_FAILURE_MESSAGE,
      });
    }
  });

  it("refuses a source with anything the user may not see", async () => {
    const secret = await createDream(stranger, { hidden: true });
    const mixed = await createPlaylist(stranger);
    await fillPlaylist(mixed, [await createDream(stranger), secret]);
    const hidden = await createPlaylist(stranger, { hidden: true });

    for (const from of [mixed, hidden]) {
      const target = await createPlaylist(owner, { prompt: promptFor(from) });
      for (const path of ["/run", "/run/preview"]) {
        await as(owner).post(`/playlist/${target.uuid}${path}`).expect(404);
      }
      expect(await storedItems(target)).toEqual([]);
    }
  });

  it("answers 400 for a playlist without an enhance prompt", async () => {
    for (const path of ["/run", "/run/preview", "/cancel"]) {
      await as(owner).post(`/playlist/${source.uuid}${path}`).expect(400);
    }
  });

  it("cancels the jobs that are left and keeps finished dreams", async () => {
    await run();
    const [a, b] = await enhancedDreams();
    await setStatus([a], DreamStatusType.PROCESSED);
    await jobsForDream(a.uuid)[0].remove();

    expect(await run("/cancel")).toEqual({ cancelled: 1 });

    expect((await storedDream(a.uuid)).status).toBe("processed");
    expect(await storedDream(b.uuid)).toMatchObject({
      status: "failed",
      error: "Cancelled by user",
    });
    expect(pendingJobsForDream(b.uuid)).toEqual([]);
  });
});
