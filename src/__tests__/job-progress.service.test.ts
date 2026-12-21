import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Socket } from "socket.io";
import { VIDEO_INGEST_QUEUE } from "constants/job.constants";
import type { DreamJobProgress } from "types/job-progress.types";
import {
  JobProgressService,
  attachDreamProgress,
  cacheDreamProgress,
  emitDreamJobStatus,
  getDreamProgressKey,
  getDreamProgressSnapshots,
  hydrateDreamProgress,
} from "services/job-progress.service";
import { fakeRedis } from "./integration/fakes";

const { emit, rooms, findOne, getJob, handlers } = vi.hoisted(() => ({
  emit: vi.fn(),
  rooms: vi.fn(),
  findOne: vi.fn(),
  getJob: vi.fn(),
  handlers: new Map<string, (event: object) => Promise<void>>(),
}));

vi.mock("clients/redis.client", async () => ({
  redisClient: (await import("./integration/fakes")).fakeRedis,
}));
vi.mock("database/repositories", () => ({ dreamRepository: { findOne } }));
vi.mock("socket/io", () => ({
  getIo: () => ({
    of: () => ({
      to: (names: string[]) => {
        rooms(names);
        return { emit };
      },
    }),
  }),
}));
vi.mock("bullmq", () => ({
  Queue: class {
    constructor(readonly name: string) {}
    getJob = getJob;
    close = async () => undefined;
  },
  QueueEvents: class {
    constructor(readonly name: string) {}
    on = (event: string, handler: (data: object) => Promise<void>) =>
      handlers.set(`${this.name}:${event}`, handler);
    close = async () => undefined;
  },
}));

const RENDER_QUEUE = "wani2v";
const DREAM = "dream-1";
const KEY = getDreamProgressKey(DREAM);
const PREVIEW_KEY = `job:preview:${DREAM}`;
const RUN = { run_id: "run-1", run_started_at: 1000 };

const cached = () =>
  JSON.parse(fakeRedis.entries.get(KEY) ?? "null") as DreamJobProgress | null;
const emitted = () =>
  emit.mock.calls.map(([, progress]) => progress as DreamJobProgress);

/** A progress event as the worker sends it, on the given queue. */
const relay = (data: object, queue = RENDER_QUEUE, jobId = "job-1") =>
  handlers.get(`${queue}:progress`)!({
    jobId,
    data: { dream_uuid: DREAM, user_id: 3, ...RUN, ...data },
  });
const fail = (queue = RENDER_QUEUE, jobId = "job-1") =>
  handlers.get(`${queue}:failed`)!({ jobId });
const ingest = (data: object) =>
  relay({ job_type: "video", ...data }, VIDEO_INGEST_QUEUE, "ingest-1");

beforeEach(() => {
  vi.resetAllMocks();
  fakeRedis.entries.clear();
  handlers.clear();
  new JobProgressService().start();
});

describe("relaying worker progress", () => {
  it("caches it and sends it to the rooms of the dream and its owner", async () => {
    await relay({ status: "IN_PROGRESS", progress: 40, countdown_ms: 900 });

    expect(cached()).toMatchObject({
      dream_uuid: DREAM,
      status: "IN_PROGRESS",
      stage: "rendering",
      progress: 40,
      countdown_ms: 900,
      queue: RENDER_QUEUE,
      ...RUN,
    });
    expect(rooms).toHaveBeenCalledExactlyOnceWith([`DREAM:${DREAM}`, "USER:3"]);
    expect(emit).toHaveBeenCalledExactlyOnceWith("job:progress", cached());
  });

  it.each([
    [{ output: 25 }, 25],
    [{ output: { progress: 26 } }, 26],
    [{ progress: "27" }, 27],
    [{ progress: 250 }, 100],
    [{ progress: -5 }, 0],
    [{ progress: "soon" }, null],
  ])("reads the progress in %j as %s", async (data, progress) => {
    await relay({ status: "IN_PROGRESS", ...data });
    expect(cached()?.progress).toBe(progress);
  });

  it("ignores events without a dream", async () => {
    await relay({ dream_uuid: undefined, progress: 5 });
    await handlers.get(`${RENDER_QUEUE}:progress`)!({ jobId: "1", data: 5 });
    expect(emit).not.toHaveBeenCalled();
    expect(fakeRedis.entries.size).toBe(0);
  });

  // 3e3852d: "completed" at the provider showed the dream as done too early.
  it("shows a finished render as ingesting, not as completed", async () => {
    await relay({ status: "COMPLETED", progress: 100 });
    expect(emitted()).toEqual([
      expect.objectContaining({
        status: "IN_PROGRESS",
        stage: "ingesting",
        progress: null,
      }),
    ]);
  });

  // 8caa86d: clocks of two servers decided which event came last.
  it("numbers the events of a dream in the order they were stored", async () => {
    await relay({ status: "IN_QUEUE" });
    await relay({ status: "IN_PROGRESS", progress: 10 });
    await relay({ status: "IN_PROGRESS", progress: 20 });
    expect(emitted().map(({ seq }) => seq)).toEqual([1, 2, 3]);
  });

  it("survives a Redis error", async () => {
    const get = vi.spyOn(fakeRedis, "get").mockRejectedValue(new Error("down"));
    await expect(relay({ progress: 5 })).resolves.toBeUndefined();
    get.mockRestore();
    expect(emit).not.toHaveBeenCalled();
  });
});

// 6dad924, a2f1488: late or repeated events moved the progress bar back.
describe("events that come late", () => {
  it("sends an event that changes nothing once", async () => {
    await relay({ status: "IN_PROGRESS", progress: 10 });
    await relay({ status: "IN_PROGRESS", progress: 10 });
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it("does not go back to the queue, or from ingest to rendering", async () => {
    await relay({ status: "IN_PROGRESS", progress: 10 });
    await relay({ status: "IN_QUEUE" });
    expect(cached()?.status).toBe("IN_PROGRESS");

    await ingest({ status: "IN_PROGRESS", progress: 30 });
    await relay({ status: "IN_PROGRESS", progress: 90 });
    await relay({ status: "COMPLETED" });
    expect(cached()).toMatchObject({
      stage: "ingesting",
      queue: VIDEO_INGEST_QUEUE,
      progress: 30,
    });
  });

  it("does not bring back a run that ended, but starts a newer one", async () => {
    await relay({ status: "FAILED" });
    await relay({ status: "IN_PROGRESS", progress: 50 });
    expect(cached()?.stage).toBe("failed");

    await relay({ run_id: "run-0", run_started_at: 500, progress: 50 });
    expect(cached()?.stage).toBe("failed");

    await relay({ run_id: "run-2", run_started_at: 2000, progress: 1 });
    expect(cached()).toMatchObject({
      stage: "rendering",
      progress: 1,
      run_id: "run-2",
    });
  });

  it("looks again when someone else wrote in between", async () => {
    const write = fakeRedis.eval;
    const spy = vi.spyOn(fakeRedis, "eval");
    spy.mockImplementationOnce(async (...args) => {
      spy.mockRestore();
      await emitDreamJobStatus({
        userId: 3,
        dreamUuid: DREAM,
        status: "processed",
      });
      return write(...args);
    });
    await relay({ status: "IN_PROGRESS", progress: 50 });
    expect(cached()?.stage).toBe("completed");
    expect(emitted().map(({ stage }) => stage)).toEqual(["completed"]);
  });

  it("gives up, and sends nothing, when it can never write", async () => {
    const write = vi.spyOn(fakeRedis, "eval").mockResolvedValue(0);
    const progress = {
      dream_uuid: DREAM,
      status: "IN_PROGRESS",
      stage: "rendering",
      progress: 1,
      countdown_ms: null,
      updated_at: 1,
    } as const;
    expect(await cacheDreamProgress(progress)).toBeUndefined();
    expect(write).toHaveBeenCalledTimes(5);
    write.mockRestore();
  });
});

describe("a job that fails in its queue", () => {
  it("marks the dream as failed and drops the preview", async () => {
    fakeRedis.entries.set(PREVIEW_KEY, "JPEG");
    getJob.mockResolvedValue({
      data: { dream_uuid: DREAM, user_id: 3, ...RUN },
    });
    await relay({ status: "IN_PROGRESS", progress: 60 });

    await fail();

    expect(cached()).toMatchObject({ status: "FAILED", progress: null });
    expect(fakeRedis.entries.has(PREVIEW_KEY)).toBe(false);
    expect(rooms).toHaveBeenLastCalledWith([`DREAM:${DREAM}`, "USER:3"]);
  });

  it.each([null, { data: {} }])("does nothing for the job %j", async (job) => {
    getJob.mockResolvedValue(job);
    await fail();
    expect(emit).not.toHaveBeenCalled();
  });
});

describe("the ingest queue", () => {
  // f331e45: containers do not send the job type, so it was read for every event.
  it("reads the type of a job once, and forgets the job when it ends", async () => {
    getJob.mockResolvedValue({
      data: { type: "video", dream_uuid: DREAM, user_id: 3, ...RUN },
    });
    const progress = (value: number) =>
      relay({ progress: value }, VIDEO_INGEST_QUEUE, "ingest-1");
    await progress(10);
    await progress(20);
    expect(getJob).toHaveBeenCalledTimes(1);
    expect(cached()).toMatchObject({ stage: "ingesting", progress: 20 });

    await handlers.get(`${VIDEO_INGEST_QUEUE}:completed`)!({
      jobId: "ingest-1",
    });
    await progress(30);
    expect(getJob).toHaveBeenCalledTimes(2);
  });

  it.each(["md5", "filmstrip"])("says nothing about a %s job", async (type) => {
    getJob.mockResolvedValue({ data: { type, dream_uuid: DREAM } });
    await relay({ progress: 10 }, VIDEO_INGEST_QUEUE);
    await fail(VIDEO_INGEST_QUEUE);
    expect(emit).not.toHaveBeenCalled();
  });
});

describe("emitDreamJobStatus", () => {
  const change = (status: string, progress?: number) =>
    emitDreamJobStatus({ userId: 3, dreamUuid: DREAM, status, progress });

  it.each([
    ["queue", "IN_QUEUE", "queued", null],
    ["processing", "IN_PROGRESS", "ingesting", null],
    ["processed", "COMPLETED", "completed", 100],
    ["failed", "FAILED", "failed", null],
    // 6a67f8b: a cancelled dream kept showing its old progress.
    ["none", "CANCELLED", "idle", null],
  ])("sends %s as %s", async (status, jobStatus, stage, progress) => {
    await relay({ status: "IN_PROGRESS", progress: 60 });
    await change(status);
    expect(emitted().at(-1)).toMatchObject({
      status: jobStatus,
      stage,
      progress,
      // Keeps the run, so that its late events are still recognised.
      ...RUN,
    });
  });

  it.each(["processed", "failed", "none"])(
    "drops the preview when the dream is %s",
    async (status) => {
      fakeRedis.entries.set(PREVIEW_KEY, "JPEG");
      await change("processing", 5);
      expect(fakeRedis.entries.has(PREVIEW_KEY)).toBe(true);
      await change(status);
      expect(fakeRedis.entries.has(PREVIEW_KEY)).toBe(false);
    },
  );

  it("wins over an ended run, and late events do not undo it", async () => {
    await relay({ status: "FAILED" });
    await change("processed");
    await relay({ status: "IN_PROGRESS", progress: 70 });
    expect(cached()?.stage).toBe("completed");
  });

  it("does not break the request when Redis is down", async () => {
    const get = vi.spyOn(fakeRedis, "get").mockRejectedValue(new Error("down"));
    await expect(change("processed")).resolves.toBeUndefined();
    get.mockRestore();
  });
});

describe("progress for pages that open later", () => {
  it("joins the cache with the status of each dream", async () => {
    await relay({ status: "IN_PROGRESS", progress: 45 });

    const snapshots = await getDreamProgressSnapshots([
      { uuid: DREAM, status: "processing" },
      { uuid: "no-cache", status: "queue" },
      { uuid: "done", status: "processed" },
    ]);

    expect(
      [...snapshots].map(([uuid, { stage, progress }]) => [
        uuid,
        stage,
        progress,
      ]),
    ).toEqual([
      [DREAM, "rendering", 45],
      ["no-cache", "queued", null],
      ["done", "completed", 100],
    ]);
  });

  it("trusts the row over the cache of an earlier run", async () => {
    await relay({ status: "FAILED" });
    const stage = async (status: string) =>
      (await getDreamProgressSnapshots([{ uuid: DREAM, status }])).get(DREAM)
        ?.stage;
    expect(await stage("queue")).toBe("queued");
    expect(await stage("processed")).toBe("completed");
  });

  it.each(["not json", "5", "{\"stage\":\"nope\"}", "{\"stage\":\"queued\"}"])(
    "falls back to the status for the cache entry %s",
    async (entry) => {
      fakeRedis.entries.set(KEY, entry);
      const dreams = [{ uuid: DREAM, status: "processing" }];
      expect((await getDreamProgressSnapshots(dreams)).get(DREAM)?.stage).toBe(
        "ingesting",
      );
    },
  );

  it("reads many dreams in batches, and works without Redis", async () => {
    const dreams = Array.from({ length: 450 }, (_, index) => ({
      uuid: `d${index}`,
      status: "queue",
    }));
    const mget = vi.spyOn(fakeRedis, "mget");
    expect((await getDreamProgressSnapshots(dreams)).size).toBe(450);
    expect(mget.mock.calls.map((keys) => keys.length)).toEqual([200, 200, 50]);

    mget.mockRejectedValue(new Error("down"));
    expect((await getDreamProgressSnapshots(dreams)).size).toBe(450);
    mget.mockRestore();
  });

  it("adds progress to unfinished dreams only", async () => {
    await relay({ status: "IN_PROGRESS", progress: 45 });
    const busy = { uuid: DREAM, status: "processing" };
    const done = { uuid: "done", status: "processed" };
    await attachDreamProgress([busy, done, null, undefined]);
    expect(busy).toHaveProperty("jobProgress.progress", 45);
    expect(done).not.toHaveProperty("jobProgress");
  });

  // 29dde4b: someone who opened a page without a cached event saw no status.
  it("tells a socket that joins what the row says", async () => {
    const socket = { emit: vi.fn() };
    findOne.mockResolvedValue({ uuid: DREAM, status: "processed" });
    await hydrateDreamProgress(socket as unknown as Socket, DREAM);
    expect(socket.emit).toHaveBeenCalledExactlyOnceWith(
      "job:progress",
      expect.objectContaining({ status: "COMPLETED", progress: 100 }),
    );

    findOne.mockResolvedValue(null);
    await hydrateDreamProgress(socket as unknown as Socket, "gone");
    expect(socket.emit).toHaveBeenCalledTimes(1);
  });
});

it("stop closes the queues, so that it can start again", async () => {
  const service = new JobProgressService();
  service.start();
  await service.stop();
  handlers.clear();
  service.start();
  expect(handlers.has(`${RENDER_QUEUE}:progress`)).toBe(true);
});
