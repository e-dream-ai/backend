import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  as,
  asAnonymous,
  resetFakes,
  startTestApi,
  stopTestApi,
} from "./integration/api";
import {
  Actor,
  ageDream,
  createActor,
  createAdmin,
  createDream,
  createFeedItem,
  createKeyframe,
  createPlaylist,
  creditsOf,
  fillPlaylist,
  reservedCostOf,
  storedDream,
  storedItems,
} from "./integration/factories";
import {
  fakeRedis,
  jobsForDream,
  pendingJobsForDream,
  queueState,
  r2Commands,
  r2Send,
} from "./integration/fakes";
import { randomUUID } from "crypto";
import { dreamRepository, feedItemRepository } from "database/repositories";
import { Dream } from "entities";
import { ROLES } from "constants/role.constants";
import { DreamMediaType, DreamStatusType } from "types/dream.types";
import { VoteType } from "types/vote.types";
import { QUEUE_FAILURE_MESSAGE } from "utils/dream.util";

/** Runs on our own GPUs, so it costs no provider credits. */
const FREE_PROMPT = { infinidream_algorithm: "wan-t2v", prompt: "a forest" };

/** Runs at a provider: $0.112 a second. */
const PAID_PROMPT = {
  infinidream_algorithm: "kling-i2v",
  prompt: "a forest",
  source_dream_uuid: "https://example.com/forest.png",
  duration: 5,
};
const PAID_COST = 0.56;

/** 1x1 PNG */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

const PRIVATE_USER_FIELDS = [
  "email",
  "cognitoId",
  "workOSId",
  "quota",
  "providerCreditsUsd",
  "dailyQuotaUsd",
  "last_login_at",
];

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

describe("who may call the dream API", () => {
  it("refuses a request without or with an unknown API key", async () => {
    const dream = await createDream(owner);
    const url = `/api/v1/dream/${dream.uuid}`;

    await asAnonymous().get(url).expect(401);
    await asAnonymous()
      .get(url)
      .set("Authorization", "Api-Key wrong")
      .expect(401);
  });

  it("does not let a plain user create, upload or render", async () => {
    const user = await createActor(ROLES.USER_GROUP);
    const dream = await createDream(user);

    await as(user).post("/dream").send({ name: "new" }).expect(403);
    await as(user)
      .post("/dream/create-multipart-upload")
      .send({ name: "new", extension: "mp4", parts: 1 })
      .expect(403);
    await as(user).post(`/dream/${dream.uuid}/process-dream`).expect(403);
  });

  it.each(["processing", "processed", "failed"])(
    "lets only an admin set the status to %s, also on an own dream",
    async (status) => {
      const dream = await createDream(owner, { status: DreamStatusType.QUEUE });
      const route = `/dream/${dream.uuid}/status/${status}`;

      await as(owner).post(route).send({}).expect(403);
      expect((await storedDream(dream.uuid)).status).toBe("queue");

      await as(admin).post(route).send({}).expect(200);
      expect((await storedDream(dream.uuid)).status).toBe(status);
    },
  );

  it.each([
    ["put", "", { name: "stolen" }],
    ["delete", "", undefined],
    ["put", "/thumbnail", undefined],
    ["post", "/process-dream", undefined],
    ["post", "/cancel-job", undefined],
    [
      "post",
      "/create-multipart-upload",
      { type: "thumbnail", extension: "jpg", parts: 1 },
    ],
    [
      "post",
      "/refresh-multipart-upload-url",
      { type: "thumbnail", extension: "jpg", part: 1, uploadId: "u" },
    ],
    [
      "post",
      "/complete-multipart-upload",
      { type: "thumbnail", extension: "jpg", parts: [], uploadId: "u" },
    ],
    ["post", "/abort-multipart-upload", { extension: "mp4", uploadId: "u" }],
  ] as const)(
    "refuses %s /dream/:uuid%s on the dream of someone else",
    async (method, path, body) => {
      const dream = await createDream(owner, { prompt: FREE_PROMPT });
      const before = await storedDream(dream.uuid);

      const send = (uuid: string) => {
        const url = `/dream/${uuid}${path}`;
        return as(stranger)[method](url).send(body);
      };

      await send(dream.uuid).expect(403);
      await send(randomUUID()).expect(404);

      expect(await storedDream(dream.uuid)).toEqual(before);
      expect(r2Send).not.toHaveBeenCalled();
      expect(jobsForDream(dream.uuid)).toEqual([]);
    },
  );
});

describe("GET /dream/:uuid", () => {
  it("hides a hidden dream from everyone but its owner and admins", async () => {
    const dream = await createDream(owner, { hidden: true });
    const route = `/dream/${dream.uuid}`;

    await as(stranger).get(route).expect(404);
    await as(owner).get(route).expect(200);
    await as(admin).get(route).expect(200);
  });

  // badd1bb: anyone got it with an SDK user agent.
  it("gives the original video to the owner and admins only", async () => {
    const dream = await createDream(owner, { original_video: "orig.mp4" });
    const read = async (actor: Actor, userAgent: string) =>
      (
        await as(actor)
          .get(`/dream/${dream.uuid}`)
          .set("User-Agent", userAgent)
          .expect(200)
      ).body.data.dream.original_video;

    expect(await read(stranger, "Mozilla/5.0")).toBeUndefined();
    expect(await read(stranger, "EdreamSDK")).toBeUndefined();
    expect(await read(owner, "the desktop client")).toBeUndefined();
    expect(await read(owner, "Mozilla/5.0")).toContain("orig.mp4?sig=");
    expect(await read(admin, "EdreamSDK")).toContain("orig.mp4?sig=");
  });

  // badd1bb: the private fields of the owner were sent along.
  it("shows only the public fields of the owner", async () => {
    const dream = await createDream(owner);

    const { body } = await as(stranger).get(`/dream/${dream.uuid}`).expect(200);

    expect(body.data.dream.user.uuid).toBe(owner.user.uuid);
    for (const field of PRIVATE_USER_FIELDS) {
      expect(body.data.dream.user).not.toHaveProperty(field);
    }
  });

  it("lists only the playlists that the viewer may see", async () => {
    const dream = await createDream(owner);
    const shown = await createPlaylist(owner);
    const hidden = await createPlaylist(owner, { hidden: true });
    await fillPlaylist(shown, [dream]);
    await fillPlaylist(hidden, [dream]);
    const playlists = async (actor: Actor) =>
      (
        await as(actor).get(`/dream/${dream.uuid}`).expect(200)
      ).body.data.dream.playlistItems.map(
        (item: { playlist: { uuid: string } }) => item.playlist.uuid,
      );

    expect(await playlists(stranger)).toEqual([shown.uuid]);
    expect((await playlists(owner)).sort()).toEqual(
      [shown.uuid, hidden.uuid].sort(),
    );
  });
});

describe("dream lists", () => {
  const names = (body: { data: { dreams: { name: string }[] } }) =>
    body.data.dreams.map((dream) => dream.name).sort();
  const namesFor = async (actor: Actor, route: string) =>
    names((await as(actor).get(route).expect(200)).body);

  // badd1bb: the list had every dream of the user.
  it("leaves out hidden, nsfw and unfinished dreams of someone else", async () => {
    await createDream(owner, { name: "public" });
    await createDream(owner, { name: "hidden", hidden: true });
    await createDream(owner, { name: "nsfw", nsfw: true });
    await createDream(owner, {
      name: "failed",
      status: DreamStatusType.FAILED,
    });
    const list = `/dream?userUUID=${owner.user.uuid}`;
    const adult = await createActor(ROLES.USER_GROUP, { nsfw: true });

    const seen = (await as(stranger).get(list).expect(200)).body;
    expect(names(seen)).toEqual(["public"]);
    expect(seen.data.count).toBe(1);
    expect(await namesFor(adult, list)).toEqual(["nsfw", "public"]);
    expect(await namesFor(owner, list)).toEqual(["hidden", "nsfw", "public"]);
    expect(await namesFor(admin, list)).toEqual(["hidden", "nsfw", "public"]);

    const failed = `${list}&status=failed`;
    expect(await namesFor(stranger, failed)).toEqual([]);
    expect(await namesFor(owner, failed)).toEqual(["failed"]);
  });

  it("lists all own dreams whatever their status", async () => {
    for (const status of Object.values(DreamStatusType)) {
      await createDream(owner, { name: status, status });
    }
    await createDream(stranger, { name: "not mine" });

    const { body } = await as(owner).get("/dream/my-dreams").expect(200);

    expect(names(body)).toEqual(Object.values(DreamStatusType).sort());
    expect(body.data.count).toBe(Object.values(DreamStatusType).length);
  });

  // 8261c66: an admin only got their own dreams.
  it("lists the dreams of another user for an admin only", async () => {
    await createDream(owner, { name: "of the owner", hidden: true });
    await createDream(stranger, { name: "of the stranger" });
    const route = `/dream/my-dreams?userUUID=${owner.user.uuid}`;

    expect(await namesFor(admin, route)).toEqual(["of the owner"]);
    expect(await namesFor(stranger, route)).toEqual(["of the stranger"]);
  });

  it("pages, searches and filters own dreams", async () => {
    await createDream(owner, { name: "Red fish" });
    await createDream(owner, { name: "blue fish" });
    await createDream(owner, {
      name: "red bird",
      mediaType: DreamMediaType.IMAGE,
    });
    const read = async (query: string) =>
      (await as(owner).get(`/dream/my-dreams?${query}`).expect(200)).body;

    expect(names(await read("search=red"))).toEqual(["Red fish", "red bird"]);
    expect(names(await read("mediaType=image"))).toEqual(["red bird"]);

    const page = await read("take=1&skip=1");
    expect(names(page)).toEqual(["blue fish"]);
    expect(page.data.count).toBe(3);
  });

  // f331e45: the lists had no job progress.
  it("adds the cached job progress to unfinished dreams", async () => {
    const dream = await createDream(owner, {
      status: DreamStatusType.PROCESSING,
    });
    fakeRedis.entries.set(
      `dream:progress:${dream.uuid}`,
      JSON.stringify({
        dream_uuid: dream.uuid,
        status: "IN_PROGRESS",
        stage: "rendering",
        progress: 40,
        countdown_ms: null,
        updated_at: Date.now(),
      }),
    );

    const { body } = await as(owner).get("/dream/my-dreams").expect(200);

    expect(body.data.dreams[0].jobProgress).toMatchObject({ progress: 40 });
  });
});

describe("POST /dream", () => {
  const create = (body: object, actor = owner) =>
    as(actor)
      .post("/dream")
      .send({ name: "new", ...body });

  it("queues the job of a prompt", async () => {
    const { body } = await create({ prompt: FREE_PROMPT }).expect(201);

    const { uuid } = body.data.dream;
    expect(await storedDream(uuid)).toMatchObject({
      name: "new",
      status: "queue",
      userId: owner.user.id,
    });
    const queued = jobsForDream(uuid);
    expect(queued).toHaveLength(1);
    expect(queued[0].queueName).toBe("want2v");
    expect(queued[0].data).toMatchObject({
      infinidream_algorithm: "wan-t2v",
      prompt: "a forest",
      user_id: owner.user.id,
      previous_dream_status: "none",
    });
  });

  it("does not queue a draft", async () => {
    const { body } = await create({ prompt: FREE_PROMPT, draft: true }).expect(
      201,
    );

    const { uuid } = body.data.dream;
    expect((await storedDream(uuid)).status).toBe("none");
    expect(jobsForDream(uuid)).toEqual([]);
  });

  // ed6e4a3: the dream stayed in the queue status for ever.
  it("fails the dream when its job can not be queued", async () => {
    queueState.failing = true;

    const { body } = await create({ prompt: FREE_PROMPT }).expect(201);

    const failed = { status: "failed", error: QUEUE_FAILURE_MESSAGE };
    expect(body.data.dream).toMatchObject(failed);
    expect(await storedDream(body.data.dream.uuid)).toMatchObject(failed);
  });

  // badd1bb: a job could read the hidden dream of someone else.
  it("refuses a job on a source dream that the owner may not see", async () => {
    const source = await createDream(stranger, { hidden: true });
    const prompt = {
      infinidream_algorithm: "enhance",
      video_uuid: source.uuid,
    };

    const { uuid } = (await create({ prompt }).expect(201)).body.data.dream;
    expect((await storedDream(uuid)).status).toBe("failed");
    expect(jobsForDream(uuid)).toEqual([]);

    const own = (await create({ prompt }, stranger).expect(201)).body.data
      .dream;
    expect(jobsForDream(own.uuid)).toHaveLength(1);
  });

  it("makes an image dream for an image model, and needs a prompt for it", async () => {
    const { body } = await create({
      prompt: { infinidream_algorithm: "qwen-image", prompt: "a forest" },
    }).expect(201);
    expect(body.data.dream.mediaType).toBe("image");

    await create({ mediaType: "image" }).expect(400);
  });

  it("gives the CC BY license unless the user may choose", async () => {
    const free = await createActor(ROLES.CREATOR_GROUP, {
      enableCreatingProprietaryDreams: true,
    });

    const forced = await create({ ccbyLicense: false }).expect(201);
    const chosen = await create({ ccbyLicense: false }, free).expect(201);

    expect(forced.body.data.dream.ccbyLicense).toBe(true);
    expect(chosen.body.data.dream.ccbyLicense).toBe(false);
  });

  it("lets only an admin create a hidden dream", async () => {
    await create({ hidden: true }).expect(400);
    const { body } = await create({ hidden: true }, admin).expect(201);
    expect(body.data.dream.hidden).toBe(true);
  });
});

describe("paid jobs", () => {
  const createPaidDream = (
    actor: Actor,
    fields: Partial<Omit<Dream, "prompt">> = {},
  ) =>
    createDream(actor, {
      prompt: PAID_PROMPT,
      status: DreamStatusType.NONE,
      ...fields,
    });
  const render = (dream: Dream, actor = owner) =>
    as(actor).post(`/dream/${dream.uuid}/process-dream`);

  beforeEach(async () => {
    owner = await createActor(ROLES.CREATOR_GROUP, {
      providerCreditsUsd: "1",
      dailyQuotaUsd: "10",
    });
  });

  it("takes the cost from the credits and keeps it with the dream", async () => {
    const dream = await createPaidDream(owner);

    await render(dream).expect(200);

    expect(await creditsOf(owner)).toBeCloseTo(1 - PAID_COST);
    expect((await storedDream(dream.uuid)).status).toBe("queue");
    expect(await reservedCostOf(dream)).toBeCloseTo(PAID_COST);
    expect(jobsForDream(dream.uuid)[0].data.use_global_key).toBe(true);
  });

  it("answers 400 and charges nothing for invalid parameters", async () => {
    const dream = await createDream(owner, {
      prompt: { ...PAID_PROMPT, duration: 60 },
    });

    await render(dream).expect(400);

    expect(await creditsOf(owner)).toBe(1);
    expect(jobsForDream(dream.uuid)).toEqual([]);
  });

  it("gives the cost back when the job can not be queued", async () => {
    queueState.failing = true;
    const dream = await createPaidDream(owner);

    await render(dream).expect(503);

    expect(await creditsOf(owner)).toBeCloseTo(1);
    expect(await storedDream(dream.uuid)).toMatchObject({
      status: "failed",
      error: QUEUE_FAILURE_MESSAGE,
    });
    expect(await reservedCostOf(dream)).toBeNull();
  });

  // 8be963f, 4bb6eb7: cancelled and failed jobs were not refunded.
  it("gives the cost back once when the job is cancelled", async () => {
    const dream = await createPaidDream(owner);
    await render(dream).expect(200);

    await as(owner).post(`/dream/${dream.uuid}/cancel-job`).expect(200);
    await as(owner).post(`/dream/${dream.uuid}/cancel-job`).expect(200);

    expect(await creditsOf(owner)).toBeCloseTo(1);
    expect(await reservedCostOf(dream)).toBeNull();
  });

  it("gives the cost back to the owner once when the job fails", async () => {
    const dream = await createPaidDream(owner);
    await render(dream).expect(200);
    const fail = () =>
      as(admin)
        .post(`/dream/${dream.uuid}/status/failed`)
        .send({ error: "out of memory" })
        .expect(200);

    await fail();
    await fail();

    expect(await creditsOf(owner)).toBeCloseTo(1);
    expect(await storedDream(dream.uuid)).toMatchObject({
      status: "failed",
      error: "out of memory",
    });
    expect(await reservedCostOf(dream)).toBeNull();
  });

  it("keeps the cost of a finished job, also when it is cancelled later", async () => {
    const dream = await createPaidDream(owner);
    await render(dream).expect(200);

    await as(admin)
      .post(`/dream/${dream.uuid}/status/processed`)
      .send({ processedVideoSize: 10 })
      .expect(200);
    await as(owner).post(`/dream/${dream.uuid}/cancel-job`).expect(200);

    expect(await creditsOf(owner)).toBeCloseTo(1 - PAID_COST);
  });
});

describe("POST /dream/:uuid/cancel-job", () => {
  const cancel = (dream: Dream) =>
    as(owner).post(`/dream/${dream.uuid}/cancel-job`).expect(200);

  // 6a67f8b: the dream kept its queue status and its cached preview.
  it.each([DreamStatusType.NONE, DreamStatusType.PROCESSED])(
    "stops the job and gives the dream its status back: %s",
    async (status) => {
      const dream = await createDream(owner, { status, prompt: FREE_PROMPT });
      await as(owner).post(`/dream/${dream.uuid}/process-dream`).expect(200);
      expect((await storedDream(dream.uuid)).status).toBe("queue");
      fakeRedis.entries.set(`job:preview:${dream.uuid}`, "frame");

      const { body } = await cancel(dream);

      expect(body.data).toMatchObject({ jobFound: true, statusRestored: true });
      expect((await storedDream(dream.uuid)).status).toBe(status);
      expect(pendingJobsForDream(dream.uuid)).toEqual([]);
      expect(jobsForDream(dream.uuid)[0].data).toMatchObject({
        cancelled_by_user: true,
        cancel_runpod: true,
      });
      expect(fakeRedis.entries.has(`job:preview:${dream.uuid}`)).toBe(false);
    },
  );

  it("uses the video to choose the status when the dream was already queued", async () => {
    const dream = await createDream(owner, {
      status: DreamStatusType.QUEUE,
      video: "done.mp4",
      prompt: FREE_PROMPT,
    });
    await as(owner).post(`/dream/${dream.uuid}/process-dream`).expect(200);

    await cancel(dream);

    expect((await storedDream(dream.uuid)).status).toBe("processed");
  });

  // ed6e4a3: a dream whose job was gone could never leave the queue.
  it("clears a queued dream that has had no job for a minute", async () => {
    const fresh = await createDream(owner, { status: DreamStatusType.QUEUE });
    const stale = await createDream(owner, { status: DreamStatusType.QUEUE });
    await ageDream(stale, 120);

    expect((await cancel(fresh)).body.data.statusRestored).toBe(false);
    expect((await cancel(stale)).body.data.statusRestored).toBe(true);

    expect((await storedDream(fresh.uuid)).status).toBe("queue");
    expect((await storedDream(stale.uuid)).status).toBe("none");
  });

  it("leaves a finished dream alone", async () => {
    const dream = await createDream(owner, { video: "done.mp4" });
    await ageDream(dream, 120);

    await cancel(dream);

    expect((await storedDream(dream.uuid)).status).toBe("processed");
  });
});

describe("dream uploads", () => {
  // 79f5e8c: the response had every column of the user.
  it("creates a dream and signs a URL for every part", async () => {
    const { body } = await as(owner)
      .post("/dream/create-multipart-upload")
      .send({ name: "mine", extension: "mp4", parts: 3 })
      .expect(201);

    expect(body.data.urls).toHaveLength(3);
    expect(body.data.uploadId).toBe("upload-1");
    expect(body.data.dream.user.uuid).toBe(owner.user.uuid);
    for (const field of ["email", "providerCreditsUsd", "dailyQuotaUsd"]) {
      expect(body.data.dream.user).not.toHaveProperty(field);
    }
    const { uuid } = body.data.dream;
    expect(await storedDream(uuid)).toMatchObject({
      status: "none",
      userId: owner.user.id,
    });
    expect(r2Commands("CreateMultipartUploadCommand")).toMatchObject([
      { Key: `${owner.user.cognitoId}/${uuid}/${uuid}.mp4` },
    ]);
  });

  it("refuses a new file for the dream of someone else", async () => {
    const dream = await createDream(owner);

    await as(stranger)
      .post("/dream/create-multipart-upload")
      .send({ uuid: dream.uuid, extension: "mp4", parts: 1 })
      .expect(403);

    expect(r2Send).not.toHaveBeenCalled();
  });

  it("stores and queues an uploaded video", async () => {
    const dream = await createDream(owner, { status: DreamStatusType.NONE });
    const parts = [{ ETag: "etag", PartNumber: 1 }];

    await as(owner)
      .post(`/dream/${dream.uuid}/complete-multipart-upload`)
      .send({
        type: "dream",
        extension: "mp4",
        uploadId: "upload-1",
        parts,
        name: "uploaded",
      })
      .expect(201);

    const key = `${owner.user.cognitoId}/${dream.uuid}/${dream.uuid}.mp4`;
    expect(await storedDream(dream.uuid)).toMatchObject({
      name: "uploaded",
      original_video: key,
      status: "queue",
    });
    expect(r2Commands("CompleteMultipartUploadCommand")).toMatchObject([
      { Key: key, UploadId: "upload-1", MultipartUpload: { Parts: parts } },
    ]);
    expect(jobsForDream(dream.uuid).map((job) => job.data)).toMatchObject([
      { type: "video", extension: "mp4", user_id: owner.user.id },
    ]);
  });

  it("stores the processed video of a job without another job", async () => {
    const dream = await createDream(owner, {
      status: DreamStatusType.PROCESSING,
      original_video: "orig.mp4",
    });

    await as(admin)
      .post(`/dream/${dream.uuid}/complete-multipart-upload`)
      .send({
        type: "dream",
        processed: true,
        extension: "mp4",
        uploadId: "u",
        parts: [],
      })
      .expect(201);

    expect(await storedDream(dream.uuid)).toMatchObject({
      original_video: "orig.mp4",
      video: `${owner.user.cognitoId}/${dream.uuid}/${dream.uuid}_processed.mp4`,
      status: "processing",
    });
    expect(jobsForDream(dream.uuid)).toEqual([]);
  });

  it("uses one thumbnail name from the start to the end of the upload", async () => {
    const dream = await createDream(owner);

    await as(owner)
      .post(`/dream/${dream.uuid}/create-multipart-upload`)
      .send({ type: "thumbnail", extension: "jpg", parts: 1 })
      .expect(201);
    await as(owner)
      .post(`/dream/${dream.uuid}/complete-multipart-upload`)
      .send({
        type: "thumbnail",
        extension: "jpg",
        uploadId: "upload-1",
        parts: [],
      })
      .expect(201);

    const [{ Key: created }] = r2Commands("CreateMultipartUploadCommand");
    const [{ Key: completed }] = r2Commands("CompleteMultipartUploadCommand");
    expect(completed).toBe(created);
    expect((await storedDream(dream.uuid)).thumbnail).toBe(created);
  });

  it("fails the dream when R2 can not complete the upload", async () => {
    const dream = await createDream(owner, { status: DreamStatusType.NONE });
    r2Send.mockRejectedValueOnce(new Error("R2 is down"));

    await as(owner)
      .post(`/dream/${dream.uuid}/complete-multipart-upload`)
      .send({ type: "dream", extension: "mp4", uploadId: "u", parts: [] })
      .expect(500);

    expect((await storedDream(dream.uuid)).status).toBe("failed");
    expect(jobsForDream(dream.uuid)).toEqual([]);
  });

  it("fails and deletes the dream of an aborted upload", async () => {
    const dream = await createDream(owner, { status: DreamStatusType.NONE });

    await as(owner)
      .post(`/dream/${dream.uuid}/abort-multipart-upload`)
      .send({ extension: "mp4", uploadId: "upload-1" })
      .expect(200);

    expect(r2Commands("AbortMultipartUploadCommand")).toMatchObject([
      { UploadId: "upload-1" },
    ]);
    const stored = await storedDream(dream.uuid);
    expect(stored.status).toBe("failed");
    expect(stored.deleted_at).not.toBeNull();
  });

  it("replaces and removes the thumbnail", async () => {
    const dream = await createDream(owner, { thumbnail: "old.jpg" });
    const route = `/dream/${dream.uuid}/thumbnail`;

    await as(owner).put(route).attach("file", PNG, "new.png").expect(200);

    const { thumbnail } = await storedDream(dream.uuid);
    expect(thumbnail).toMatch(/\/thumbnails\/.*\.png$/);
    expect(r2Commands("PutObjectCommand")).toMatchObject([{ Key: thumbnail }]);

    await as(owner).put(route).expect(200);
    expect((await storedDream(dream.uuid)).thumbnail).toBeNull();
  });
});

describe("POST /dream/:uuid/status/processed", () => {
  it("stores the result and puts the dream in the feed once", async () => {
    const dream = await createDream(owner, {
      status: DreamStatusType.PROCESSING,
    });
    const finish = () =>
      as(admin)
        .post(`/dream/${dream.uuid}/status/processed`)
        .send({
          processedVideoSize: 1000,
          processedVideoFrames: 60,
          processedVideoFPS: 30,
          activityLevel: 1.5,
          filmstrip: [1, 2],
          md5: "abc",
        })
        .expect(200);

    await finish();
    await finish();

    const stored = await storedDream(dream.uuid);
    expect(stored).toMatchObject({
      status: "processed",
      processedVideoFrames: 60,
      activityLevel: 1.5,
      md5: "abc",
    });
    expect(stored.filmstrip).toHaveLength(2);
    const feedItems = await feedItemRepository.find({
      where: { dreamItem: { id: dream.id } },
      relations: { user: true },
    });
    expect(feedItems.map((item) => item.user.id)).toEqual([owner.user.id]);
  });
});

describe("PUT /dream/:uuid", () => {
  const update = (dream: Dream, body: object, actor = owner) =>
    as(actor).put(`/dream/${dream.uuid}`).send(body);

  it("updates only the fields in the request", async () => {
    const dream = await createDream(owner, {
      description: "keep me",
      nsfw: true,
    });

    const { body } = await update(dream, { name: "renamed" }).expect(200);

    expect(body.data.dream.name).toBe("renamed");
    expect(await storedDream(dream.uuid)).toMatchObject({
      name: "renamed",
      description: "keep me",
      nsfw: true,
    });
  });

  it("keeps admin fields away from the owner", async () => {
    const dream = await createDream(owner);

    for (const body of [
      { hidden: true },
      { status: "failed" },
      { original_video: "x.mp4" },
      { user: stranger.user.uuid },
    ]) {
      await update(dream, body).expect(400);
    }
    await update(dream, { featureRank: 9, name: "ok" }).expect(200);
    await update(dream, { displayedOwner: stranger.user.id }).expect(200);

    expect(
      await dreamRepository.findOneOrFail({
        where: { id: dream.id },
        relations: { displayedOwner: true },
      }),
    ).toMatchObject({
      name: "ok",
      userId: owner.user.id,
      displayedOwner: null,
      featureRank: 0,
      hidden: false,
      status: "processed",
      original_video: null,
    });
  });

  it("does not let an owner without the right drop the CC BY license", async () => {
    const dream = await createDream(owner, { ccbyLicense: true });

    await update(dream, { ccbyLicense: false }).expect(200);
    expect((await storedDream(dream.uuid)).ccbyLicense).toBe(true);

    await update(dream, { ccbyLicense: false }, admin).expect(200);
    expect((await storedDream(dream.uuid)).ccbyLicense).toBe(false);
  });

  it("sets, keeps and removes keyframes", async () => {
    const [start, end] = await Promise.all([
      createKeyframe(owner, "start"),
      createKeyframe(owner, "end"),
    ]);
    const dream = await createDream(owner);

    await update(dream, {
      startKeyframe: start.uuid,
      endKeyframe: end.uuid,
    }).expect(200);
    await update(dream, { startKeyframe: null }).expect(200);

    const stored = await storedDream(dream.uuid);
    expect(stored.startKeyframe).toBeNull();
    expect(stored.endKeyframe?.uuid).toBe(end.uuid);

    await update(dream, { name: "no", startKeyframe: randomUUID() }).expect(
      404,
    );
    expect((await storedDream(dream.uuid)).name).toBe("a dream");
  });

  it("lets an admin move the dream and its feed item to another user", async () => {
    const dream = await createDream(owner);
    const feedItem = await createFeedItem(owner, dream);

    await update(dream, { user: randomUUID() }, admin).expect(404);
    expect((await storedDream(dream.uuid)).userId).toBe(owner.user.id);

    await update(dream, { user: stranger.user.uuid }, admin).expect(200);
    expect((await storedDream(dream.uuid)).userId).toBe(stranger.user.id);
    expect(
      await feedItemRepository.findOne({
        where: { id: feedItem.id, user: { id: stranger.user.id } },
      }),
    ).not.toBeNull();
  });
});

describe("dream votes", () => {
  const vote = (dream: Dream, type: string, actor = stranger) =>
    as(actor).put(`/dream/${dream.uuid}/${type}`).expect(200);
  const counts = async (dream: Dream) => {
    const { upvotes, downvotes } = await storedDream(dream.uuid);
    return [upvotes, downvotes];
  };

  it("counts one vote per user, whatever they press", async () => {
    const dream = await createDream(owner);

    await vote(dream, "upvote");
    await vote(dream, "upvote");
    expect(await counts(dream)).toEqual([1, 0]);

    await vote(dream, "downvote");
    expect(await counts(dream)).toEqual([0, 1]);

    await vote(dream, "upvote", owner);
    expect(await counts(dream)).toEqual([1, 1]);

    await vote(dream, "unvote");
    await vote(dream, "unvote");
    expect(await counts(dream)).toEqual([1, 0]);

    const { body } = await as(owner)
      .get(`/dream/${dream.uuid}/vote`)
      .expect(200);
    expect(body.data.vote.vote).toBe(VoteType.UPVOTE);
  });

  // badd1bb: votes at the same time were counted twice.
  it("counts votes at the same moment once", async () => {
    const dream = await createDream(owner);

    await Promise.all(Array.from({ length: 5 }, () => vote(dream, "upvote")));

    expect(await counts(dream)).toEqual([1, 0]);
  });
});

describe("DELETE /dream/:uuid", () => {
  it("deletes the dream, its playlist items and its feed item", async () => {
    const dream = await createDream(owner);
    const other = await createDream(owner);
    const playlist = await createPlaylist(stranger);
    await fillPlaylist(playlist, [dream, other]);
    const feedItem = await createFeedItem(owner, dream);

    await as(owner).delete(`/dream/${dream.uuid}`).expect(200);

    await as(owner).get(`/dream/${dream.uuid}`).expect(404);
    expect((await storedDream(dream.uuid)).deleted_at).not.toBeNull();
    expect(
      (await storedItems(playlist)).map((item) => item.dreamItem?.uuid),
    ).toEqual([other.uuid]);
    expect(await feedItemRepository.findOneBy({ id: feedItem.id })).toBeNull();
    expect((await storedDream(other.uuid)).deleted_at).toBeNull();
  });
});

describe("dream images", () => {
  // badd1bb: the preview of a hidden dream was open to all.
  it("shows the preview of a job to those who may see the dream", async () => {
    const dream = await createDream(owner, { hidden: true });
    const route = `/dream/${dream.uuid}/preview`;
    const preview = async () =>
      (await as(owner).get(route).expect(200)).body.data.preview_frame;

    expect(await preview()).toBeNull();
    fakeRedis.entries.set(`job:preview:${dream.uuid}`, "frame");

    expect(await preview()).toBe("frame");
    await as(stranger).get(route).expect(404);
  });

  it("signs the thumbnail for those who may see the dream", async () => {
    const dream = await createDream(owner, {
      hidden: true,
      thumbnail: "thumb.jpg",
    });
    const empty = await createDream(owner);

    const { body } = await as(owner)
      .get(`/dream/${dream.uuid}/thumbnail`)
      .expect(200);
    expect(body.data.url).toContain("thumb.jpg?sig=");
    await as(stranger).get(`/dream/${dream.uuid}/thumbnail`).expect(404);
    await as(owner).get(`/dream/${empty.uuid}/thumbnail`).expect(404);
  });
});
