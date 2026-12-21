import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetFakes, startTestApi, stopTestApi } from "./integration/api";
import {
  Actor,
  createActor,
  createAdmin,
  createDream,
  creditsOf,
  reservedCostOf,
  storedDream,
} from "./integration/factories";
import { jobsForDream, queueState } from "./integration/fakes";
import { randomUUID } from "crypto";
import {
  dreamRepository,
  feedItemRepository,
  userRepository,
} from "database/repositories";
import { ROLES } from "constants/role.constants";
import { DreamMediaType, DreamStatusType } from "types/dream.types";
import { VoteType } from "types/vote.types";
import {
  canViewDream,
  createFeedItem,
  getFileExtension,
  getIdleDreamStatus,
  getTopDreams,
  getVotedDreams,
  handleVoteDream,
  processDreamFilmstripRequest,
  processDreamMd5Request,
  processDreamRequest,
  refundReservedDreamCost,
  resolveDreamQueue,
} from "utils/dream.util";

let owner: Actor;
let stranger: Actor;
let admin: Actor;

beforeAll(startTestApi);
afterAll(stopTestApi);

beforeEach(async () => {
  resetFakes();
  [owner, stranger, admin] = await Promise.all([
    createActor(),
    createActor(),
    createAdmin(),
  ]);
});

describe("refundReservedDreamCost", () => {
  const withCredits = (providerCreditsUsd: number) =>
    createActor(ROLES.CREATOR_GROUP, {
      providerCreditsUsd: String(providerCreditsUsd),
      dailyQuotaUsd: "10",
    });

  // 4bb6eb7: the cost was cleared, but never given back.
  it("gives the cost back and clears it", async () => {
    const user = await withCredits(3);
    const dream = await createDream(user, { reservedCostUsd: 0.56 });
    await refundReservedDreamCost(dream.uuid, user.user.id);
    expect(await creditsOf(user)).toBeCloseTo(3.56);
    expect(await reservedCostOf(dream)).toBeNull();
  });

  it("gives it back once when several calls come at the same moment", async () => {
    const user = await withCredits(3);
    const dream = await createDream(user, { reservedCostUsd: 0.5 });
    await Promise.all(
      [1, 2, 3, 4].map(() => refundReservedDreamCost(dream.uuid, user.user.id)),
    );
    expect(await creditsOf(user)).toBeCloseTo(3.5);
  });

  it("does not go over the daily quota", async () => {
    const user = await withCredits(9.9);
    const dream = await createDream(user, { reservedCostUsd: 0.5 });
    await refundReservedDreamCost(dream.uuid, user.user.id);
    expect(await creditsOf(user)).toBe(10);
  });

  it("does nothing for a dream without a cost, or no dream", async () => {
    const user = await withCredits(3);
    const dream = await createDream(user);
    await refundReservedDreamCost(dream.uuid, user.user.id);
    await refundReservedDreamCost(randomUUID(), user.user.id);
    expect(await creditsOf(user)).toBe(3);
  });
});

describe("canViewDream", () => {
  it("follows the visibility of the dream", async () => {
    const open = await createDream(owner);
    const hidden = await createDream(owner, { hidden: true });
    const nsfw = await createDream(owner, { nsfw: true });
    const viewers = [owner, admin, stranger].map(({ user }) => user);
    // The role decides who is an admin.
    for (const viewer of viewers) {
      viewer.role = (
        await userRepository.findOneOrFail({
          where: { id: viewer.id },
          relations: { role: true },
        })
      ).role;
    }
    const seenBy = (uuid: string) =>
      Promise.all(viewers.map((viewer) => canViewDream(viewer, uuid)));

    expect(await seenBy(open.uuid)).toEqual([true, true, true]);
    expect(await seenBy(hidden.uuid)).toEqual([true, true, false]);
    expect(await seenBy(nsfw.uuid)).toEqual([true, true, false]);
  });

  it.each([
    ["nothing", undefined],
    ["a number", 7],
    ["a string that is no UUID", "not-a-uuid"],
    ["an object", { uuid: "x" }],
    ["the UUID of no dream", randomUUID()],
  ])("is false for %s instead of an error", async (_name, uuid) => {
    expect(await canViewDream(owner.user, uuid)).toBe(false);
  });
});

describe("processDreamRequest", () => {
  const jobOf = (dream: { uuid: string }) => {
    const [job, ...others] = jobsForDream(dream.uuid);
    expect(others).toEqual([]);
    return job;
  };

  // 4d5cc3d, badd1bb: a prompt could set the fields that decide who pays.
  it("does not let the prompt choose the dream, the user or the key", async () => {
    const dream = await createDream(owner, {
      prompt: {
        infinidream_algorithm: "wan-t2v",
        prompt: "a forest",
        dream_uuid: "other",
        user_id: 1,
        use_global_key: false,
        auto_upload: false,
      },
    });
    await processDreamRequest(dream);
    expect(jobOf(dream).data).toMatchObject({
      prompt: "a forest",
      dream_uuid: dream.uuid,
      user_id: owner.user.id,
      use_global_key: true,
      auto_upload: true,
      infinidream_algorithm: "wan-t2v",
    });
  });

  // 2b704f7
  it("fails the dream for an unknown Krea creativity, without a job or a charge", async () => {
    const user = await createActor(ROLES.CREATOR_GROUP, {
      providerCreditsUsd: "5",
      dailyQuotaUsd: "10",
    });
    const dream = await createDream(user, {
      prompt: {
        infinidream_algorithm: "krea-2-large",
        prompt: "a forest",
        creativity: "extreme",
      },
    });

    expect(await processDreamRequest(dream)).toMatchObject({
      status: "rejected",
    });

    const stored = await storedDream(dream.uuid);
    expect(stored.status).toBe(DreamStatusType.FAILED);
    expect(stored.error).toMatch(/creativity/i);
    expect(jobsForDream(dream.uuid)).toEqual([]);
    expect(await creditsOf(user)).toBe(5);
  });

  it.each([
    [DreamMediaType.VIDEO, "owner/a.b/dream.MP4", "video", "mp4"],
    [DreamMediaType.IMAGE, "owner/dream.png", "image", "png"],
  ])(
    "sends an uploaded %s %s to ingest",
    async (mediaType, file, type, extension) => {
      const dream = await createDream(owner, {
        mediaType,
        original_video: file,
      });

      expect(await processDreamRequest(dream)).toMatchObject({
        status: "queued",
        isPromptBased: false,
      });

      expect(jobOf(dream)).toMatchObject({
        queueName: "videoingest",
        data: { type, extension, user_id: owner.user.id },
      });
    },
  );

  it("ingests the upload of a dream whose algorithm is unknown", async () => {
    const dream = await createDream(owner, {
      prompt: { infinidream_algorithm: "from-elsewhere" },
      original_video: "owner/dream.mp4",
    });
    await processDreamRequest(dream);
    expect(jobOf(dream).queueName).toBe("videoingest");
  });

  it("skips a dream with nothing to process", async () => {
    const dream = await createDream(owner);
    expect(await processDreamRequest(dream)).toEqual({
      status: "skipped",
      isPromptBased: false,
    });
    expect(jobsForDream(dream.uuid)).toEqual([]);
  });

  // ed6e4a3: a dream whose job was never queued stayed in the queue forever.
  it("says so when no job could be queued", async () => {
    queueState.failing = true;
    const rendered = await createDream(owner, {
      prompt: { infinidream_algorithm: "wan-t2v", prompt: "a forest" },
    });
    const uploaded = await createDream(owner, { original_video: "a.mp4" });
    expect(await processDreamRequest(rendered)).toEqual({
      status: "failed",
      isPromptBased: true,
    });
    expect(await processDreamRequest(uploaded)).toEqual({
      status: "failed",
      isPromptBased: false,
    });
  });

  it.each([
    ["md5", processDreamMd5Request],
    ["filmstrip", processDreamFilmstripRequest],
  ])("queues a %s job", async (type, request) => {
    const dream = await createDream(owner);
    await request(dream);
    expect(jobOf(dream)).toMatchObject({
      queueName: "videoingest",
      data: { type },
    });
  });
});

describe("votes", () => {
  it("keeps the counts right through every change of mind", async () => {
    const dream = await createDream(owner);
    const vote = async (voteType: VoteType) => {
      await handleVoteDream({ dream, user: stranger.user, voteType });
      const { upvotes, downvotes } = await storedDream(dream.uuid);
      return [upvotes, downvotes];
    };
    expect(await vote(VoteType.UPVOTE)).toEqual([1, 0]);
    expect(await vote(VoteType.UPVOTE)).toEqual([1, 0]);
    expect(await vote(VoteType.DOWNVOTE)).toEqual([0, 1]);
    expect(await vote(VoteType.NONE)).toEqual([0, 0]);
  });

  it("lists the voted dreams that the viewer may see, by type and name", async () => {
    const voter = owner.user;
    const liked = await createDream(stranger, { name: "liked forest" });
    const hidden = await createDream(stranger, { hidden: true });
    const disliked = await createDream(stranger, { name: "disliked sea" });
    for (const [dream, voteType] of [
      [liked, VoteType.UPVOTE],
      [hidden, VoteType.UPVOTE],
      [disliked, VoteType.DOWNVOTE],
    ] as const) {
      await handleVoteDream({ dream, user: voter, voteType });
    }
    const list = async (
      viewer: Actor,
      options: { voteType?: VoteType; search?: string } = {},
    ) => {
      const { dreams, count } = await getVotedDreams(voter.uuid, viewer.user, {
        take: 10,
        skip: 0,
        ...options,
      });
      expect(count).toBe(dreams.length);
      return dreams.map(({ uuid }) => uuid).sort();
    };
    const uuids = (...dreams: { uuid: string }[]) =>
      dreams.map(({ uuid }) => uuid).sort();

    // badd1bb: a hidden dream showed up in the votes of others.
    expect(await list(owner)).toEqual(uuids(liked, disliked));
    expect(await list(stranger)).toEqual(uuids(liked, hidden, disliked));
    expect(await list(owner, { voteType: VoteType.DOWNVOTE })).toEqual(
      uuids(disliked),
    );
    expect(await list(owner, { search: "FOREST" })).toEqual(uuids(liked));
  });
});

describe("getTopDreams", () => {
  it("gives the most upvoted finished videos", async () => {
    const second = await createDream(owner, { upvotes: 1 });
    const first = await createDream(owner, { upvotes: 2 });
    const deleted = await createDream(owner, { upvotes: 3 });
    await dreamRepository.softDelete(deleted.id);
    const failed = await createDream(owner, {
      upvotes: 3,
      status: DreamStatusType.FAILED,
    });
    const image = await createDream(owner, {
      upvotes: 3,
      mediaType: DreamMediaType.IMAGE,
    });
    const mine = new Set(
      [second, first, deleted, failed, image].map(({ uuid }) => uuid),
    );

    const top = await getTopDreams(Number.MAX_SAFE_INTEGER);

    expect(top.filter((uuid) => mine.has(uuid))).toEqual([
      first.uuid,
      second.uuid,
    ]);
    expect(await getTopDreams(1)).toHaveLength(1);
  });
});

it("createFeedItem makes one feed item per dream", async () => {
  const dream = await createDream(owner);
  const item = await createFeedItem(dream);
  expect((await createFeedItem(dream)).id).toBe(item.id);
  expect(
    await feedItemRepository.countBy({ dreamItem: { id: dream.id } }),
  ).toBe(1);
});

describe("small helpers", () => {
  it.each([
    ["a/b.c/movie.MP4", "mp4"],
    ["movie", ""],
    ["", ""],
  ])("getFileExtension of %j is %j", (file, extension) => {
    expect(getFileExtension(file)).toBe(extension);
  });

  it("a dream with a video is idle as processed, one without as none", () => {
    expect(getIdleDreamStatus({ video: "a.mp4" })).toBe("processed");
    expect(getIdleDreamStatus({ video: null })).toBe("none");
  });

  it.each([
    [JSON.stringify({ infinidream_algorithm: "kling-i2v" }), true],
    [JSON.stringify({ infinidream_algorithm: "nope" }), false],
    ["a plain prompt", false],
    [null, false],
  ])("resolveDreamQueue of %j finds a queue: %s", (prompt, found) => {
    expect(resolveDreamQueue({ uuid: "a", prompt }) !== null).toBe(found);
  });
});
