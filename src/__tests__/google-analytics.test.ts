import { beforeEach, describe, expect, it, vi } from "vitest";
import axios from "axios";
import type { AxiosResponse } from "axios";
import { createHash } from "crypto";
import type { IncomingHttpHeaders } from "http";
import type { Socket } from "socket.io";
import { tracker } from "clients/google-analytics";
import {
  requestContextMiddleware,
  socketRequestContextMiddleware,
} from "middlewares/request-context-middleware";
import type { RequestType, ResponseType } from "types/express.types";
import { getRequestContext } from "utils/api.util";
import { SessionTracker } from "utils/socket-session-tracker";

vi.mock("axios");

interface GAPayload {
  client_id: string;
  user_id: string;
  events: { name: string; params: Record<string, unknown> }[];
}

const post = vi.mocked(axios.post);

const sentPayloads = () =>
  post.mock.calls.map(([, payload]) => payload as GAPayload);

const sentParams = () => sentPayloads()[0].events[0].params;

describe("GA4EventTracker.sendEvent", () => {
  beforeEach(() => {
    post.mockReset().mockResolvedValue({ data: {} } as AxiosResponse);
  });

  it("sends the platform, architecture and OS version as separate params", async () => {
    await tracker.sendEvent("user-uuid", "CLIENT_START", {
      app_type: "native macos arm64 27.2",
      app_version: "0.17.2",
    });

    expect(sentParams()).toMatchObject({
      user_uuid: "user-uuid",
      app_type: "macos",
      app_arch: "arm64",
      app_os_version: "27.2",
      app_version: "0.17.2",
    });
  });

  it("sends an older client's platform with no architecture or OS version", async () => {
    await tracker.sendEvent("user-uuid", "CLIENT_START", {
      app_type: "native w64",
      app_version: "0.16.1",
    });

    const params = sentParams();
    expect(params.app_type).toBe("w64");
    expect(params.app_arch).toBeUndefined();
    expect(params.app_os_version).toBeUndefined();
  });

  it("sends an event that has no app type", async () => {
    await tracker.sendEvent("user-uuid", "DREAM_UPLOADED", { size_bytes: 1 });

    expect(sentParams()).toEqual({ user_uuid: "user-uuid", size_bytes: 1 });
  });
});

describe("what a client's events say about it", () => {
  const USER = "user-uuid";
  const CLIENT_ID = "3f0c1f5e-8a3b-4c1d-9e2f-5a6b7c8d9e0f";
  const ACCOUNT_CLIENT_ID = createHash("sha256").update(USER).digest("hex");

  beforeEach(() => {
    post.mockReset().mockResolvedValue({ data: {} } as AxiosResponse);
  });

  /** Sends one event of each kind for a client that sends these headers */
  const sendEvents = async (headers: IncomingHttpHeaders) => {
    const res = { locals: {} } as ResponseType;
    await requestContextMiddleware({ headers } as RequestType, res, vi.fn());
    await tracker.sendEventWithRequestContext(res, USER, "CLIENT_HELLO", {});

    const socket = { handshake: { headers }, data: {} } as unknown as Socket;
    await socketRequestContextMiddleware(socket, vi.fn());
    await tracker.sendEventWithSocketRequestContext(
      socket,
      USER,
      "DREAM_PLAYED",
      {},
    );

    vi.useFakeTimers();
    const sessions = new SessionTracker();
    const { clientId, clientMode } = getRequestContext(headers);
    sessions.createSession({
      socketId: "socket",
      userUUID: USER,
      clientId,
      clientMode,
    });
    sessions.handlePing("socket");
    sessions.endSession("socket");
    vi.clearAllTimers();
    vi.useRealTimers();

    const payloads = sentPayloads();
    expect(payloads.map(({ events }) => events[0].name)).toEqual([
      "client_hello",
      "dream_played",
      "client_start",
      "client_ping",
      "client_end",
    ]);
    return payloads;
  };

  it.each([
    ["the client's ID", { "edream-client-id": CLIENT_ID }, CLIENT_ID],
    [
      "the client's ID in lowercase",
      { "edream-client-id": CLIENT_ID.toUpperCase() },
      CLIENT_ID,
    ],
    ["the account, when no ID is sent", {}, ACCOUNT_CLIENT_ID],
    [
      "the account, when the ID is not a UUID",
      { "edream-client-id": "unknown" },
      ACCOUNT_CLIENT_ID,
    ],
  ])("counts them for %s", async (_name, headers, clientId) => {
    for (const payload of await sendEvents(headers)) {
      expect(payload).toMatchObject({ client_id: clientId, user_id: USER });
    }
  });

  it.each(["app", "screensaver", "wallpaper"])(
    "reports the %s mode",
    async (mode) => {
      for (const { events } of await sendEvents({
        "edream-client-mode": mode,
      })) {
        expect(events[0].params.app_mode).toBe(mode);
      }
    },
  );

  it.each([{}, { "edream-client-mode": "toaster" }])(
    "reports no mode when it is missing or unknown: %j",
    async (headers) => {
      for (const { events } of await sendEvents(headers)) {
        expect(events[0].params.app_mode).toBeUndefined();
      }
    },
  );
});
