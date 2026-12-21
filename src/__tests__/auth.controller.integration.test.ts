import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  asAnonymous,
  resetFakes,
  startTestApi,
  stopTestApi,
} from "./integration/api";
import {
  createActor,
  createAdmin,
  createDream,
  createPlaylist,
  fillPlaylist,
} from "./integration/factories";
import { randomUUID } from "crypto";
import {
  BadRequestException,
  GenericServerException,
  OauthException,
  RateLimitExceededException,
  type User as WorkOSUser,
} from "@workos-inc/node";
import { sign } from "jsonwebtoken";
import appDataSource from "database/app-data-source";
import { userRepository } from "database/repositories";
import { Feature, Invite, Role, User } from "entities";
import { FEATURES } from "constants/feature.constants";
import { ROLES } from "constants/role.constants";
import env from "shared/env";
import * as socket from "socket/io";
import { workos } from "utils/workos.util";

/** `.env.test` has no real UUIDs here, and a signup looks the playlist up. */
vi.hoisted(() => {
  process.env.DESIGNED_PLAYLIST_UUID = globalThis.crypto.randomUUID();
  process.env.SHEEP_PLAYLIST_UUID = globalThis.crypto.randomUUID();
});

/**
 * Real routes, users and SQL. Only WorkOS itself is replaced, method by
 * method; a method that a test does not expect fails the request.
 */
const workosFake = {
  authenticateWithCode: vi.fn(),
  authenticateWithPassword: vi.fn(),
  authenticateWithMagicAuth: vi.fn(),
  authenticateWithEmailVerification: vi.fn(),
  authenticateWithSessionCookie: vi.fn(),
  getSessionFromCookie: vi.fn(),
  loadSealedSession: vi.fn(),
  listOrganizationMemberships: vi.fn(),
  listUsers: vi.fn(),
  createMagicAuth: vi.fn(),
  createPasswordReset: vi.fn(),
  createUser: vi.fn(),
  deleteUser: vi.fn(),
  sendVerificationEmail: vi.fn(),
  createOrganizationMembership: vi.fn(),
};

const workOSUser = (fields: Partial<WorkOSUser> = {}) =>
  ({
    id: `workos-${randomUUID()}`,
    email: `${randomUUID()}@example.com`,
    emailVerified: true,
    firstName: "Ada",
    lastName: "Lovelace",
    ...fields,
  }) as WorkOSUser;

const workOSUserOf = (user: User, fields: Partial<WorkOSUser> = {}) =>
  workOSUser({ id: user.workOSId!, email: user.email, ...fields });

const post = (route: string, body: object = {}) =>
  asAnonymous().post(`/api/v2/auth${route}`).send(body);

const sessionCookies = (response: { headers: object }): string[] =>
  (
    (response.headers as Record<string, string[] | undefined>)["set-cookie"] ??
    []
  ).filter((cookie) => cookie.startsWith("wos-session="));

const usersByEmail = (email: string) =>
  userRepository.find({
    where: { email },
    relations: { role: true, signupInvite: true, currentPlaylist: true },
    withDeleted: true,
  });

/** Makes WorkOS accept the session `sealed` as this user's. */
const acceptSession = (user: WorkOSUser) => {
  workosFake.authenticateWithSessionCookie.mockResolvedValue({
    authenticated: true,
  });
  workosFake.getSessionFromCookie.mockResolvedValue({
    user,
    accessToken: sign({ sid: "session-1" }, "any key"),
  });
  workosFake.listOrganizationMemberships.mockResolvedValue({ data: [] });
};

const getSignedIn = (route: string) =>
  asAnonymous().get(`/api/v2/auth${route}`).set("Cookie", "wos-session=sealed");

const signedInData = async (route: string) =>
  (await getSignedIn(route).expect(200)).body.data;

const arriveTogether = (count: number) => {
  let waiting = 0;
  const { promise, resolve } = Promise.withResolvers<void>();
  return () => {
    if (++waiting === count) resolve();
    return promise;
  };
};

const requireInviteCode = (isActive: boolean) =>
  appDataSource
    .getRepository(Feature)
    .update({ name: FEATURES.SIGNUP_WITH_CODE }, { isActive });

beforeAll(async () => {
  await startTestApi();
  Object.assign(workos, {
    userManagement: new Proxy(workosFake, {
      get: (fake, name) =>
        Reflect.get(fake, name) ??
        (() => {
          throw new Error(`unexpected ${String(name)}`);
        }),
    }),
  });
});
afterAll(stopTestApi);

beforeEach(() => {
  resetFakes();
  for (const [name, method] of Object.entries(workosFake)) {
    method.mockReset().mockRejectedValue(new Error(`unexpected ${name}`));
  }
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("signing in", () => {
  const SIGN_INS = [
    [
      "with a password",
      "authenticateWithPassword",
      (email: string) => post("/login", { email, password: "secret1" }),
    ],
    [
      "with a code from an email",
      "authenticateWithMagicAuth",
      (email: string) => post("/magic", { email, code: "123456" }),
    ],
    [
      "through the WorkOS callback",
      "authenticateWithCode",
      () => asAnonymous().get("/api/v2/auth/callback?code=abc"),
    ],
  ] as const;

  it.each(SIGN_INS)(
    "%s returns the user and the session",
    async (_name, method, signIn) => {
      const { user } = await createActor();
      workosFake[method].mockResolvedValue({
        user: workOSUserOf(user),
        sealedSession: "sealed",
      });

      const response = await signIn(user.email).expect(200);

      expect(response.body.data).toMatchObject({
        sealedSession: "sealed",
        user: { uuid: user.uuid },
      });
      const [cookie] = sessionCookies(response);
      expect(cookie).toMatch(/^wos-session=sealed;/);
      expect(cookie).toMatch(/HttpOnly/);
      expect(cookie).toMatch(/Secure/);
      const stored = await userRepository.findOneByOrFail({ id: user.id });
      expect(stored.verified).toBe(true);
      expect(stored.last_login_at).not.toBeNull();
    },
  );

  it.each(SIGN_INS)(
    "%s is refused on a deleted account, and clears the session",
    async (_name, method, signIn) => {
      const { user } = await createActor();
      await userRepository.softDelete(user.id);
      workosFake[method].mockResolvedValue({
        user: workOSUserOf(user),
        sealedSession: "sealed",
      });

      const response = await signIn(user.email).expect(401);

      expect(response.body.errorCode).toBe("USER_NOT_FOUND");
      expect(sessionCookies(response).at(-1)).toMatch(/^wos-session=;/);
      const stored = await usersByEmail(user.email);
      expect(stored).toHaveLength(1);
      expect(stored[0].last_login_at).toBeNull();
    },
  );

  it("creates an account for someone who is new", async () => {
    const newcomer = workOSUser();
    workosFake.authenticateWithCode.mockResolvedValue({
      user: newcomer,
      sealedSession: "sealed",
    });
    await asAnonymous().get("/api/v2/auth/callback?code=abc").expect(200);

    const [user, ...others] = await usersByEmail(newcomer.email);
    expect(others).toEqual([]);
    expect(user).toMatchObject({
      workOSId: newcomer.id,
      name: "Ada",
      lastName: "Lovelace",
      role: { name: ROLES.USER_GROUP },
    });
  });

  it("needs an email address, a password and a code", async () => {
    await post("/login", {
      email: "not an address",
      password: "secret1",
    }).expect(400);
    await post("/login", { email: "a@example.com" }).expect(400);
    await post("/magic", { code: "123456" }).expect(400);
    await asAnonymous().get("/api/v2/auth/callback").expect(400);
  });
});

describe("matching a WorkOS user to an account", () => {
  const callback = () => asAnonymous().get("/api/v2/auth/callback?code=abc");
  const signIn = (user: WorkOSUser) => {
    workosFake.authenticateWithCode.mockResolvedValue({
      user,
      sealedSession: "sealed",
    });
    return callback();
  };

  // 974f5c1: the email was matched first, so changing it there lost the account.
  it("goes by the WorkOS id, also when the email changed", async () => {
    const { user } = await createActor();
    const { user: other } = await createActor();

    const moved = await signIn(
      workOSUserOf(user, { email: `new-${user.email}` }),
    ).expect(200);
    expect(moved.body.data.user.uuid).toBe(user.uuid);

    const taken = await signIn(
      workOSUserOf(user, { email: other.email }),
    ).expect(200);
    expect(taken.body.data.user.uuid).toBe(user.uuid);
  });

  it("links an older account by its email, whatever the capitals", async () => {
    const { user } = await createActor(ROLES.USER_GROUP, {
      workOSId: null,
      email: `Ada.${randomUUID()}@Example.com`,
    });
    const workOS = workOSUser({ email: user.email.toUpperCase() });

    const response = await signIn(workOS).expect(200);

    expect(response.body.data.user.uuid).toBe(user.uuid);
    const stored = await userRepository.findOneByOrFail({ id: user.id });
    expect(stored.workOSId).toBe(workOS.id);
    // 115193c: the address stays as the user typed it.
    expect(stored.email).toBe(user.email);
  });

  // badd1bb: anyone could take over an account by signing up with its address.
  it("does not link an account by an unverified email", async () => {
    const { user } = await createActor(ROLES.USER_GROUP, { workOSId: null });

    const response = await signIn(
      workOSUser({ email: user.email, emailVerified: false }),
    ).expect(401);

    expect(response.body.data?.user).toBeUndefined();
    expect(
      (await userRepository.findOneByOrFail({ id: user.id })).workOSId,
    ).toBeNull();
  });

  // 974f5c1: two first requests at the same moment made two accounts.
  it("makes one account when someone new arrives twice at once", async () => {
    const newcomer = workOSUser();
    const together = arriveTogether(4);
    workosFake.authenticateWithCode.mockImplementation(async () => {
      await together();
      return { user: newcomer, sealedSession: "sealed" };
    });

    const responses = await Promise.all([1, 2, 3, 4].map(callback));

    expect(responses.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
    expect(await usersByEmail(newcomer.email)).toHaveLength(1);
  });
});

describe("asking for a sign-in code", () => {
  it("sends it to a known user", async () => {
    workosFake.listUsers.mockResolvedValue({ data: [workOSUser()] });
    workosFake.createMagicAuth.mockResolvedValue({ id: "magic" });

    await post("/magic", { email: "ada@example.com" }).expect(200);

    expect(workosFake.createMagicAuth).toHaveBeenCalledExactlyOnceWith({
      email: "ada@example.com",
    });
  });

  it("says when the user is unknown", async () => {
    workosFake.listUsers.mockResolvedValue({ data: [] });
    const { body } = await post("/magic", {
      email: "nobody@example.com",
    }).expect(400);
    expect(body.errorCode).toBe("USER_NOT_FOUND");
    expect(workosFake.createMagicAuth).not.toHaveBeenCalled();
  });

  // a16d94c, 813a317
  it.each(["/magic", "/create-password-reset"])(
    "%s sends nothing to a deleted account, without saying so",
    async (route) => {
      const { user } = await createActor();
      await userRepository.softDelete(user.id);
      await post(route, { email: user.email.toUpperCase() }).expect(200);
      expect(workosFake.createMagicAuth).not.toHaveBeenCalled();
      expect(workosFake.createPasswordReset).not.toHaveBeenCalled();
    },
  );

  it("sends a password reset", async () => {
    workosFake.createPasswordReset.mockResolvedValue({});
    await post("/create-password-reset", { email: "ada@example.com" }).expect(
      200,
    );
    expect(workosFake.createPasswordReset).toHaveBeenCalledTimes(1);
  });
});

describe("errors from WorkOS", () => {
  const codeError = (status: number, message: string, code?: string) =>
    new GenericServerException(status, message, { code }, "request");

  it.each([
    [codeError(400, "no", "invalid_one_time_code"), 400, "INVALID_CODE"],
    [codeError(400, "no", "expired_one_time_code"), 400, "CODE_EXPIRED"],
    [codeError(400, "no", "code_locked_out"), 400, "CODE_LOCKED_OUT"],
    [codeError(400, "Too many failed attempts"), 400, "CODE_LOCKED_OUT"],
    [codeError(502, "Bad gateway"), 503, "UNKNOWN"],
    [
      new OauthException(400, "request", "invalid_grant", "Wrong code", {}),
      400,
      "INVALID_CODE",
    ],
    [
      new BadRequestException({ message: "Bad email", requestID: "request" }),
      400,
      "BAD_REQUEST",
    ],
    [new Error("secret detail"), 400, "UNKNOWN"],
  ])("%s answers %s %s without a session", async (error, status, errorCode) => {
    workosFake.authenticateWithMagicAuth.mockRejectedValue(error);

    const response = await post("/magic", {
      email: "ada@example.com",
      code: "123456",
    }).expect(status);

    expect(response.body.errorCode).toBe(errorCode);
    expect(JSON.stringify(response.body)).not.toContain("secret detail");
    expect(sessionCookies(response)).toEqual([]);
  });

  it("passes on how long to wait when WorkOS limits us", async () => {
    workosFake.authenticateWithMagicAuth.mockRejectedValue(
      new RateLimitExceededException("slow down", "request", 42),
    );
    const response = await post("/magic", {
      email: "ada@example.com",
      code: "123456",
    }).expect(429);
    expect(response.headers["retry-after"]).toBe("42");
    expect(response.body).toMatchObject({
      errorCode: "RATE_LIMITED",
      retryAfterSeconds: 42,
    });
  });
});

describe("POST /refresh", () => {
  const refreshWith = (result: object) => {
    const refresh = vi.fn().mockResolvedValue(result);
    workosFake.loadSealedSession.mockReset().mockReturnValue({ refresh });
  };

  it.each([
    ["the cookie", "Cookie", "wos-session=sealed"],
    ["the header of the desktop client", "Authorization", "Bearer sealed"],
  ])("renews the session in %s", async (_name, header, value) => {
    const { user } = await createActor();
    refreshWith({
      authenticated: true,
      sealedSession: "renewed",
      session: { user: workOSUserOf(user) },
    });

    const response = await post("/refresh").set(header, value).expect(200);

    expect(workosFake.loadSealedSession).toHaveBeenCalledWith(
      expect.objectContaining({ sessionData: "sealed" }),
    );
    expect(response.body.data).toMatchObject({
      sealedSession: "renewed",
      user: { uuid: user.uuid },
    });
    expect(sessionCookies(response)[0]).toMatch(/^wos-session=renewed;/);
  });

  // The clients choose between a retry and a new sign-in by these codes.
  it.each([
    ["invalid_grant", "SESSION_EXPIRED"],
    ["invalid_session_cookie", "SESSION_INVALID"],
    ["no_session_cookie_provided", "NO_SESSION"],
    ["mfa_enrollment", "MFA_ENROLLMENT_REQUIRED"],
    ["sso_required", "SSO_REQUIRED"],
    ["something_new", "SESSION_EXPIRED"],
    [undefined, "UNKNOWN"],
  ])("answers the reason %s with %s", async (reason, errorCode) => {
    refreshWith({ authenticated: false, reason });
    const response = await post("/refresh")
      .set("Cookie", "wos-session=sealed")
      .expect(400);
    expect(response.body.errorCode).toBe(errorCode);
    expect(sessionCookies(response)).toEqual([]);
  });

  it("is refused on a deleted account", async () => {
    const { user } = await createActor();
    await userRepository.softDelete(user.id);
    refreshWith({
      authenticated: true,
      sealedSession: "renewed",
      session: { user: workOSUserOf(user) },
    });
    const response = await post("/refresh")
      .set("Cookie", "wos-session=sealed")
      .expect(401);
    expect(JSON.stringify(response.body)).not.toContain("renewed");
  });
});

describe("logout", () => {
  // badd1bb: the sockets of the session stayed open after signing out.
  it("ends the session at WorkOS, its sockets and the cookie", async () => {
    const { user } = await createActor();
    acceptSession(workOSUserOf(user));
    workosFake.loadSealedSession.mockReset().mockReturnValue({
      getLogoutUrl: async () => "https://workos.example.com/logout",
    });
    const fetched = vi.fn().mockResolvedValue({});
    vi.stubGlobal("fetch", fetched);
    const disconnect = vi.spyOn(socket, "disconnectRoom");

    const response = await post("/logout")
      .set("Cookie", "wos-session=sealed")
      .expect(200);

    expect(fetched).toHaveBeenCalledExactlyOnceWith(
      "https://workos.example.com/logout",
    );
    expect(disconnect).toHaveBeenCalledExactlyOnceWith("SESSION:session-1");
    expect(sessionCookies(response).at(-1)).toMatch(/^wos-session=;/);
  });

  it("needs a session", async () => {
    await post("/logout").expect(401);
  });
});

describe("POST /signup", () => {
  const signup = (body: object = {}) => {
    const email = `${randomUUID()}@Example.com`;
    const created = workOSUser({ email, emailVerified: false });
    workosFake.listUsers.mockResolvedValue({ data: [] });
    workosFake.createUser.mockResolvedValue(created);
    workosFake.deleteUser.mockResolvedValue(undefined);
    workosFake.createMagicAuth.mockResolvedValue({ id: "magic" });
    workosFake.createOrganizationMembership.mockResolvedValue({});
    return {
      email,
      created,
      send: () =>
        post("/signup", {
          email,
          firstname: "Ada",
          lastname: "Lovelace",
          ...body,
        }),
    };
  };

  const createInvite = async (size: number, role?: string) =>
    appDataSource.getRepository(Invite).save({
      code: randomUUID(),
      size,
      signupRole: role
        ? await appDataSource
          .getRepository(Role)
          .findOneByOrFail({ name: role as Role["name"] })
        : null,
    });
  const placesLeft = async ({ id }: { id: number }) =>
    (await appDataSource.getRepository(Invite).findOneByOrFail({ id })).size;

  beforeEach(() => requireInviteCode(false));
  afterEach(() => requireInviteCode(false));

  it("creates the user here and at WorkOS, and emails a sign-in code", async () => {
    const { email, created, send } = signup();
    await send().expect(200);

    const [user] = await usersByEmail(email);
    expect(user).toMatchObject({
      workOSId: created.id,
      name: "Ada",
      role: { name: ROLES.USER_GROUP },
      signupInvite: null,
    });
    // The page signs in with authenticateWithMagicAuth, which refuses the
    // code of sendVerificationEmail.
    expect(workosFake.createMagicAuth).toHaveBeenCalledExactlyOnceWith({
      email,
    });
    expect(workosFake.sendVerificationEmail).not.toHaveBeenCalled();
    expect(workosFake.createOrganizationMembership).toHaveBeenCalledWith({
      userId: created.id,
      organizationId: env.WORKOS_ORGANIZATION_ID,
      roleSlug: ROLES.USER_GROUP,
    });
  });

  it("starts a new user on the default playlist", async () => {
    const playlist = await createPlaylist(await createAdmin(), {
      uuid: env.DESIGNED_PLAYLIST_UUID,
    });
    const { email, send } = signup();
    await send().expect(200);
    const [user] = await usersByEmail(email);
    expect(user.currentPlaylist?.uuid).toBe(playlist.uuid);
  });

  it("refuses a known email, and the email of a deleted account", async () => {
    const known = signup();
    workosFake.listUsers.mockResolvedValue({ data: [workOSUser()] });
    const { body } = await known.send().expect(400);
    expect(body.message).toBe("User already exists.");

    const { user } = await createActor();
    await userRepository.softDelete(user.id);
    await signup({ email: user.email }).send().expect(401);

    expect(workosFake.createUser).not.toHaveBeenCalled();
  });

  it("gives the role of the invite and uses up one place", async () => {
    const invite = await createInvite(2, ROLES.CREATOR_GROUP);
    const { email, send } = signup({ code: invite.code });
    await send().expect(200);

    const [user] = await usersByEmail(email);
    expect(user.role.name).toBe(ROLES.CREATOR_GROUP);
    expect(user.signupInvite?.id).toBe(invite.id);
    expect(workosFake.createOrganizationMembership).toHaveBeenCalledWith(
      expect.objectContaining({ roleSlug: ROLES.CREATOR_GROUP }),
    );
    expect(await placesLeft(invite)).toBe(1);
  });

  it("refuses a wrong or used-up code when codes are in use", async () => {
    await requireInviteCode(true);
    const usedUp = await createInvite(0);
    for (const code of ["wrong", usedUp.code]) {
      const { body } = await signup({ code }).send().expect(400);
      expect(body.message).toBe("Invalid invite code.");
    }
    expect(workosFake.createUser).not.toHaveBeenCalled();
  });

  // 1a8fa8a
  it("lets people without a code in, also when codes are in use", async () => {
    await requireInviteCode(true);
    const { email, send } = signup({ code: "" });
    await send().expect(200);
    expect(await usersByEmail(email)).toHaveLength(1);
  });

  // badd1bb: people who signed up at the same moment could share the last place.
  it("gives the last place of an invite to one person", async () => {
    // With codes off, a person who arrives after the place is gone would be
    // let in without a code, so the result would depend on timing.
    await requireInviteCode(true);
    const invite = await createInvite(1);
    workosFake.createUser.mockReset();
    const people = [
      signup({ code: invite.code }),
      signup({ code: invite.code }),
    ];
    const together = arriveTogether(people.length);
    workosFake.createUser.mockImplementation(
      async ({ email }: { email: string }) => {
        await together();
        return people.find((person) => person.email === email)!.created;
      },
    );

    const responses = await Promise.all(people.map(({ send }) => send()));

    expect(responses.map(({ status }) => status).sort()).toEqual([200, 400]);
    expect(await placesLeft(invite)).toBe(0);
    const refused = people[responses.findIndex(({ status }) => status === 400)];
    expect(await usersByEmail(refused.email)).toEqual([]);
  });
});

describe("the signed-in user", () => {
  it("is returned to a request with a session only", async () => {
    const { user } = await createActor();
    acceptSession(workOSUserOf(user));
    const { body } = await getSignedIn("/user").expect(200);
    expect(body.data.user).toMatchObject({
      uuid: user.uuid,
      email: user.email,
    });
    await asAnonymous().get("/api/v2/auth/user").expect(401);
  });

  it("gets the current dream and playlist, or null", async () => {
    const actor = await createActor();
    acceptSession(workOSUserOf(actor.user));
    expect((await signedInData("/dream/current")).dream).toBeNull();
    expect((await signedInData("/playlist/current")).playlist).toBeNull();

    const dream = await createDream(actor);
    const playlist = await createPlaylist(actor);
    await userRepository.update(actor.user.id, {
      currentDream: { id: dream.id },
      currentPlaylist: { id: playlist.id },
    });
    expect((await signedInData("/dream/current")).dream.uuid).toBe(dream.uuid);
    expect((await signedInData("/playlist/current")).playlist.uuid).toBe(
      playlist.uuid,
    );
  });

  // cc13618
  it("no longer gets a current dream or playlist that was hidden since", async () => {
    const actor = await createActor();
    const other = await createActor();
    const dream = await createDream(other, { hidden: true });
    const playlist = await createPlaylist(other, { hidden: true });
    await userRepository.update(actor.user.id, {
      currentDream: { id: dream.id },
      currentPlaylist: { id: playlist.id },
    });
    acceptSession(workOSUserOf(actor.user));

    expect((await signedInData("/dream/current")).dream).toBeNull();
    expect((await signedInData("/playlist/current")).playlist).toBeNull();
    expect(JSON.stringify(await signedInData("/user"))).not.toContain(
      playlist.uuid,
    );
  });

  // c7a8852
  it("sees no NSFW dream as the thumbnail of a playlist that is not NSFW", async () => {
    const actor = await createActor(ROLES.CREATOR_GROUP, { nsfw: true });
    const playlist = await createPlaylist(actor);
    const nsfw = await createDream(actor, {
      nsfw: true,
      thumbnail: "nsfw.png",
    });
    await fillPlaylist(playlist, [nsfw]);
    await userRepository.update(actor.user.id, {
      currentPlaylist: { id: playlist.id },
    });
    acceptSession(workOSUserOf(actor.user));

    expect(
      (await signedInData("/playlist/current")).playlist.thumbnail,
    ).toBeFalsy();

    await fillPlaylist(playlist, [
      nsfw,
      await createDream(actor, { thumbnail: "safe.png" }),
    ]);
    expect(
      (await signedInData("/playlist/current")).playlist.thumbnail,
    ).toContain("safe.png");
  });
});
