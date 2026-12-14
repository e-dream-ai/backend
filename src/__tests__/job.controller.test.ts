import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RequestType, ResponseType } from "types/express.types";

describe("job.controller", () => {
  const createReqRes = () => {
    const req: Partial<RequestType> = {
      body: {},
      params: {},
      query: {},
      headers: {},
      cookies: {},
    };
    const json = vi.fn();
    const status = vi.fn(() => ({ json }));
    const res: Partial<ResponseType> = {
      status: status as unknown as (code: number) => ResponseType,
      locals: {},
      cookie: vi.fn(),
    };
    return {
      req: req as RequestType,
      res: res as ResponseType,
      json,
      status,
    };
  };

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("handleGetJobs returns jobs list", async () => {
    const { req, res, json, status } = createReqRes();

    vi.doMock("constants/job.constants", () => ({
      __esModule: true,
      DEFAULT_QUEUE: "q",
    }));
    vi.doMock("utils/job.util", () => ({
      __esModule: true,
      getQueueValues: vi.fn().mockResolvedValue(["1"]),
    }));
    vi.doMock("utils/responses.util", () => ({
      __esModule: true,
      jsonResponse: <T>(p: T) => p,
    }));

    const { handleGetJobs } = await import("controllers/job.controller");
    await handleGetJobs(req, res);
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({
      success: true,
      data: { jobs: ["1"] },
    });
  });
});
