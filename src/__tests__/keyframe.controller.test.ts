import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RequestType, ResponseType } from "types/express.types";

const MOCKED_MODULES = [
  "database/repositories",
  "utils/keyframe.util",
  "utils/permissions.util",
  "utils/r2.util",
  "utils/responses.util",
  "utils/transform.util",
  "utils/uploadVersion.util",
  "utils/user.util",
];

describe("keyframe.controller", () => {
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
      locals: { user: { id: 1, uuid: "u1", role: { name: "user" } } },
      cookies: {},
    } as unknown as ResponseType;
    return { req, res, json, status };
  };

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  afterEach(() => {
    MOCKED_MODULES.forEach((path) => vi.doUnmock(path));
  });

  it("handleGetKeyframe returns transformed keyframe", async () => {
    const { req, res, json, status } = createReqRes();
    req.params.uuid = "k1";
    vi.doMock("utils/keyframe.util", () => ({
      findOneKeyframe: vi.fn().mockResolvedValue({ id: 9 }),
      getKeyframeSelectedColumns: () => ({}),
      keepVisibleKeyframeDreams: <T>(keyframe: T) => keyframe,
    }));
    vi.doMock("utils/transform.util", () => ({
      transformKeyframeWithSignedUrls: vi
        .fn()
        .mockResolvedValue({ id: 9, image: "signed" }),
    }));
    vi.doMock("utils/responses.util", () => ({
      jsonResponse: (p: unknown) => p,
    }));

    const { handleGetKeyframe } = await import(
      "controllers/keyframe.controller"
    );
    await handleGetKeyframe(req, res);
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({
      success: true,
      data: { keyframe: { id: 9, image: "signed" } },
    });
  });

  it("handleGetKeyframes returns list with count", async () => {
    const { req, res, json, status } = createReqRes();
    req.query = { userUUID: "u1", take: "2", skip: "0" };
    const keyframeRepository = {
      find: vi.fn().mockResolvedValue([{ id: 1 }]),
      count: vi.fn().mockResolvedValue(1),
    };
    vi.doMock("database/repositories", () => ({
      keyframeRepository,
    }));
    vi.doMock("utils/keyframe.util", () => ({
      getKeyframeSelectedColumns: () => ({}),
      getKeyframeFindOptionsRelations: () => ({}),
      keepVisibleKeyframeDreams: <T>(keyframe: T) => keyframe,
    }));
    vi.doMock("utils/transform.util", () => ({
      transformKeyframesWithSignedUrls: vi.fn().mockResolvedValue([{ id: 1 }]),
    }));
    vi.doMock("utils/responses.util", () => ({
      jsonResponse: (p: unknown) => p,
    }));

    const { handleGetKeyframes } = await import(
      "controllers/keyframe.controller"
    );
    await handleGetKeyframes(req, res);
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({
      success: true,
      data: { keyframes: [{ id: 1 }], count: 1 },
    });
  });

  it("handleCreateKeyframe creates and returns 201", async () => {
    const { req, res, json, status } = createReqRes();
    req.body = { name: "KF" };
    const publicKeyframe = { id: 5, name: "KF", user: { id: 1 } };
    const keyframeRepository = {
      save: vi.fn().mockResolvedValue({
        id: 5,
        name: "KF",
        user: { id: 1, email: "owner@example.com", currentDream: {} },
      }),
      findOneOrFail: vi.fn().mockResolvedValue(publicKeyframe),
    };
    vi.doMock("database/repositories", () => ({
      keyframeRepository,
    }));
    vi.doMock("utils/responses.util", () => ({
      jsonResponse: (p: unknown) => p,
    }));

    const { handleCreateKeyframe } = await import(
      "controllers/keyframe.controller"
    );
    await handleCreateKeyframe(req, res);
    expect(keyframeRepository.findOneOrFail).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 5 }, relations: { user: true } }),
    );
    expect(status).toHaveBeenCalledWith(201);
    expect(json).toHaveBeenCalledWith({
      success: true,
      data: { keyframe: publicKeyframe },
    });
  });

  it("handleInitKeyframeImageUpload presigns and returns uploadId", async () => {
    const { req, res, json, status } = createReqRes();
    req.params.uuid = "k1";
    req.body = { extension: "jpg" };

    const keyframe = { id: 10, uuid: "k1", user: { id: 1 } };
    const keyframeRepository = {
      find: vi.fn().mockResolvedValue([keyframe]),
    };
    vi.doMock("database/repositories", () => ({
      keyframeRepository,
    }));
    vi.doMock("utils/keyframe.util", () => ({
      getKeyframeSelectedColumns: () => ({}),
    }));
    vi.doMock("utils/permissions.util", () => ({
      canExecuteAction: () => true,
    }));
    vi.doMock("utils/user.util", () => ({
      getUserIdentifier: () => "u1",
    }));
    const createMultipartUpload = vi.fn().mockResolvedValue("up-1");
    const getUploadPartSignedUrl = vi.fn().mockResolvedValue("p1");
    const generateKeyframePath = vi
      .fn()
      .mockReturnValue("u1/keyframes/k1/k1.jpg");
    vi.doMock("utils/r2.util", () => ({
      createMultipartUpload,
      getUploadPartSignedUrl,
      generateKeyframePath,
    }));
    vi.doMock("utils/uploadVersion.util", () => ({
      setKeyframeVersion: vi.fn().mockResolvedValue(1),
    }));
    vi.doMock("utils/responses.util", () => ({
      jsonResponse: (p: unknown) => p,
      handleInternalServerError: vi.fn(),
    }));

    const { handleInitKeyframeImageUpload } = await import(
      "controllers/keyframe.controller"
    );
    await handleInitKeyframeImageUpload(req, res);
    expect(createMultipartUpload).toHaveBeenCalledWith(
      "u1/keyframes/k1/k1.jpg",
    );
    expect(getUploadPartSignedUrl).toHaveBeenCalledWith(
      "u1/keyframes/k1/k1.jpg",
      "up-1",
      1,
    );
    expect(status).toHaveBeenCalledWith(201);
    expect(json).toHaveBeenCalled();
  });

  it("handleCompleteKeyframeImageUpload updates image and completes multipart", async () => {
    const { req, res, status } = createReqRes();
    req.params.uuid = "k1";
    req.body = {
      uploadId: "up-1",
      extension: "jpg",
      parts: [{ ETag: "e", PartNumber: 1 }],
    };

    const keyframe = { id: 10, uuid: "k1", user: { id: 1 } };
    const keyframeRepository = {
      find: vi.fn().mockResolvedValue([keyframe]),
      update: vi.fn().mockResolvedValue({}),
    };
    vi.doMock("database/repositories", () => ({
      keyframeRepository,
    }));
    vi.doMock("utils/keyframe.util", () => ({
      getKeyframeSelectedColumns: () => ({}),
    }));
    vi.doMock("utils/permissions.util", () => ({
      canExecuteAction: () => true,
    }));
    vi.doMock("utils/user.util", () => ({
      getUserIdentifier: () => "u1",
    }));
    const completeMultipartUpload = vi.fn().mockResolvedValue({});
    const generateKeyframePath = vi
      .fn()
      .mockReturnValue("u1/keyframes/k1/k1.jpg");
    vi.doMock("utils/r2.util", () => ({
      completeMultipartUpload,
      generateKeyframePath,
    }));
    vi.doMock("utils/uploadVersion.util", () => ({
      getKeyframeVersion: vi.fn().mockResolvedValue(1),
      delKeyframeVersion: vi.fn().mockResolvedValue(1),
    }));
    vi.doMock("utils/responses.util", () => ({
      jsonResponse: (p: unknown) => p,
      handleInternalServerError: vi.fn(),
    }));

    const { handleCompleteKeyframeImageUpload } = await import(
      "controllers/keyframe.controller"
    );
    await handleCompleteKeyframeImageUpload(req, res);
    expect(keyframeRepository.update).toHaveBeenCalledWith(10, {
      image: "u1/keyframes/k1/k1.jpg",
    });
    expect(completeMultipartUpload).toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(201);
  });

  it("handleUpdateKeyframe updates fields and displayedOwner for admin", async () => {
    const { req, res, json, status } = createReqRes();
    req.params.uuid = "k1";
    req.body = { name: "New KF", displayedOwner: 99 };
    const keyframe = { id: 15, user: { id: 1 } };
    const updated = {
      id: 15,
      name: "New KF",
      displayedOwner: { id: 99 },
    };
    const keyframeRepository = { update: vi.fn().mockResolvedValue({}) };
    const userRepository = {
      findOneBy: vi.fn().mockResolvedValue({ id: 99 }),
    };
    vi.doMock("database/repositories", () => ({
      keyframeRepository,
      userRepository,
    }));
    vi.doMock("utils/keyframe.util", () => ({
      findOneKeyframe: vi
        .fn()
        .mockResolvedValueOnce(keyframe)
        .mockResolvedValueOnce(updated),
      getKeyframeSelectedColumns: () => ({}),
      keepVisibleKeyframeDreams: <T>(keyframe: T) => keyframe,
    }));
    vi.doMock("utils/permissions.util", () => ({
      canExecuteAction: () => true,
    }));
    vi.doMock("utils/user.util", () => ({
      isAdmin: () => true,
    }));
    vi.doMock("utils/responses.util", () => ({
      jsonResponse: (p: unknown) => p,
    }));

    const { handleUpdateKeyframe } = await import(
      "controllers/keyframe.controller"
    );
    await handleUpdateKeyframe(req, res);
    expect(userRepository.findOneBy).toHaveBeenCalledWith({ id: 99 });
    expect(keyframeRepository.update).toHaveBeenCalledWith(
      15,
      expect.objectContaining({ displayedOwner: { id: 99 } }),
    );
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ success: true }),
    );
  });

  it("handleDeleteImageKeyframe clears image when permitted", async () => {
    const { req, res, status } = createReqRes();
    req.params.uuid = "k1";
    const keyframeRepository = {
      update: vi.fn().mockResolvedValue({ affected: 1 }),
    };
    vi.doMock("database/repositories", () => ({
      keyframeRepository,
    }));
    vi.doMock("utils/keyframe.util", () => ({
      findOneKeyframe: vi.fn().mockResolvedValue({ id: 7, user: { id: 1 } }),
      getKeyframeSelectedColumns: () => ({}),
    }));
    vi.doMock("utils/permissions.util", () => ({
      canExecuteAction: () => true,
    }));
    vi.doMock("utils/responses.util", () => ({
      jsonResponse: (p: unknown) => p,
    }));

    const { handleDeleteImageKeyframe } = await import(
      "controllers/keyframe.controller"
    );
    await handleDeleteImageKeyframe(req, res);
    expect(keyframeRepository.update).toHaveBeenCalledWith(7, { image: null });
    expect(status).toHaveBeenCalledWith(200);
  });

  it("handleDeleteKeyframe soft removes when permitted", async () => {
    const { req, res, json, status } = createReqRes();
    req.params.uuid = "k1";
    const keyframeRepository = {
      softRemove: vi.fn().mockResolvedValue({}),
    };
    vi.doMock("database/repositories", () => ({
      keyframeRepository,
    }));
    vi.doMock("utils/keyframe.util", () => ({
      findOneKeyframe: vi.fn().mockResolvedValue({ id: 7, user: { id: 1 } }),
      getKeyframeSelectedColumns: () => ({}),
    }));
    vi.doMock("utils/permissions.util", () => ({
      canExecuteAction: () => true,
    }));
    vi.doMock("utils/responses.util", () => ({
      jsonResponse: (p: unknown) => p,
    }));

    const { handleDeleteKeyframe } = await import(
      "controllers/keyframe.controller"
    );
    await handleDeleteKeyframe(req, res);
    expect(keyframeRepository.softRemove).toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({ success: true });
  });
});
