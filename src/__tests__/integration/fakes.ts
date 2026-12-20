import { randomUUID } from "crypto";
import { vi } from "vitest";

/**
 * In-memory stand-ins for the services outside Postgres: Redis, the BullMQ job
 * queues, and R2. They keep just enough state for a test to look at.
 */

const entries = new Map<string, string>();

const multi = () => {
  const replies: [null, unknown][] = [];
  const chain = {
    incr: (key: string) => {
      const next = Number(entries.get(key) ?? 0) + 1;
      entries.set(key, String(next));
      replies.push([null, next]);
      return chain;
    },
    expire: () => {
      replies.push([null, 1]);
      return chain;
    },
    exec: async () => replies,
  };
  return chain;
};

export const fakeRedis = {
  entries,
  ping: async () => "PONG",
  get: async (key: string) => entries.get(key) ?? null,
  mget: async (...keys: string[]) =>
    keys.map((key) => entries.get(key) ?? null),
  set: async (key: string, value: unknown, ...options: unknown[]) => {
    if (options.includes("NX") && entries.has(key)) return null;
    entries.set(key, String(value));
    return "OK";
  },
  del: async (...keys: string[]) =>
    keys.filter((key) => entries.delete(key)).length,
  /** Only script in use: compare-and-set of the job progress. */
  eval: async (
    _script: string,
    _keyCount: number,
    key: string,
    expected: string,
    next: string,
  ) => {
    if ((entries.get(key) ?? "") !== expected) return 0;
    entries.set(key, next);
    return 1;
  },
  multi,
  /** Raw commands come from the rate limiter only: [hits, time left]. */
  call: async (command: string) => (command === "SCRIPT" ? "sha" : [1, 60_000]),
  on: () => fakeRedis,
  duplicate: () => fakeRedis,
  quit: async () => "OK",
};

type JobData = Record<string, unknown>;

export class FakeJob {
  readonly id = randomUUID();
  removed = false;

  constructor(
    readonly queueName: string,
    public data: JobData,
    public state: "waiting" | "active" | "delayed" = "waiting",
  ) {}

  updateProgress = async () => undefined;
  getState = async () => this.state;
  updateData = async (data: JobData) => {
    this.data = data;
  };
  remove = async () => {
    this.removed = true;
  };
  moveToFailed = async () => {
    this.removed = true;
  };
}

/** Jobs of every queue. Tests find theirs by the dream they belong to. */
export const jobs: FakeJob[] = [];

export const jobsForDream = (dreamUuid: string): FakeJob[] =>
  jobs.filter((job) => job.data.dream_uuid === dreamUuid);

export const pendingJobsForDream = (dreamUuid: string): FakeJob[] =>
  jobsForDream(dreamUuid).filter((job) => !job.removed);

/** Set `failing` to make the queues refuse new jobs, as when Redis is down. */
export const queueState = { failing: false };

export class FakeQueue {
  constructor(readonly name: string) {}

  private inState = async (state: FakeJob["state"]) =>
    jobs.filter(
      (job) =>
        job.queueName === this.name && !job.removed && job.state === state,
    );

  add = async (_name: string, data: JobData) => {
    if (queueState.failing) throw new Error("Queue is unavailable");
    const job = new FakeJob(this.name, data);
    jobs.push(job);
    return job;
  };
  getWaiting = () => this.inState("waiting");
  getActive = () => this.inState("active");
  getDelayed = () => this.inState("delayed");
  on = () => this;
  close = async () => undefined;
}

type R2Command = {
  constructor: { name: string };
  input: Record<string, unknown>;
};

/** Every request to R2 goes through here. */
export const r2Send = vi.fn(async (command: R2Command) =>
  command.constructor.name === "CreateMultipartUploadCommand"
    ? { UploadId: "upload-1" }
    : {},
);

export const r2Commands = (name: string): Record<string, unknown>[] =>
  r2Send.mock.calls
    .map(([command]) => command)
    .filter((command) => command.constructor.name === name)
    .map((command) => command.input);
