import { ResponseType } from "types/express.types";
import { WorkOS, GenericServerException } from "@workos-inc/node";
import env from "shared/env";
import { syncWorkOSUser } from "./user.util";
import { workOSCookieConfig } from "constants/cookie.constants";
import { jsonResponse } from "./responses.util";
import httpStatus from "http-status";
import { AUTH_MESSAGES } from "constants/messages/auth.constant";
import type { SessionCookieData, User as WorkOSUser } from "@workos-inc/node";
import { APP_LOGGER } from "shared/logger";
import { decode as decodeJwt } from "jsonwebtoken";

/**
 * WorkOS client
 */
export const workos = new WorkOS({
  apiKey: env.WORKOS_API_KEY,
  clientId: env.WORKOS_CLIENT_ID,
});

export { workOSCookieConfig };

/**
 * Authenticates a user with WorkOS and retrieves their session
 * @param authToken - Authentication token from the request
 * @returns WorkOS session if authenticated, null otherwise
 */
export const authenticateAndGetWorkOSSession = async (
  authToken: string | undefined,
) => {
  if (!authToken) {
    return null;
  }

  const { authenticated } =
    await workos.userManagement.authenticateWithSessionCookie({
      sessionData: authToken,
      cookiePassword: env.WORKOS_COOKIE_PASSWORD,
    });

  if (!authenticated) return null;

  return workos.userManagement.getSessionFromCookie({
    sessionData: authToken,
    cookiePassword: env.WORKOS_COOKIE_PASSWORD,
  });
};

const ACTIVE_SESSIONS_PAGE_SIZE = 100;

export const getWorkOSSessionId = (
  session: Pick<SessionCookieData, "accessToken">,
): string | undefined => {
  const claims = decodeJwt(session.accessToken);
  const sessionId = typeof claims === "object" ? claims?.sid : undefined;

  return typeof sessionId === "string" ? sessionId : undefined;
};

export const getSealedSessionId = async (
  sealedSession: string,
): Promise<string | undefined> => {
  const session = await workos.userManagement.getSessionFromCookie({
    sessionData: sealedSession,
    cookiePassword: env.WORKOS_COOKIE_PASSWORD,
  });

  return session ? getWorkOSSessionId(session) : undefined;
};

export const isWorkOSSessionActive = async (
  workOSUserId: string,
  sessionId: string,
): Promise<boolean> => {
  const sessions = await workos.userManagement.listSessions(workOSUserId, {
    limit: ACTIVE_SESSIONS_PAGE_SIZE,
  });

  return sessions.data.some(
    (session) => session.id === sessionId && session.status === "active",
  );
};

/**
 * WorkOS could not be reached or could not answer, so nothing is known about
 * the session. Callers must not sign the user out because of it.
 */
export class WorkOSUnavailableError extends Error {
  constructor(reason: string) {
    super(`WorkOS is temporarily unavailable: ${reason}`);
    this.name = "WorkOSUnavailableError";
  }
}

// Failures to fetch the WorkOS keys that the access token is checked against
const KEY_FETCH_FAILURE_CODES = ["ERR_JWKS_TIMEOUT", "ERR_JOSE_GENERIC"];

type WorkOSFailure = Error & {
  code?: string;
  cause?: { name?: string; rawStatus?: number };
};

const isKeyFetchFailure = (error: WorkOSFailure) =>
  error instanceof TypeError ||
  (error.code !== undefined && KEY_FETCH_FAILURE_CODES.includes(error.code));

const isTemporaryStatus = (status: number | undefined) =>
  status !== undefined && (status === 408 || status === 429 || status >= 500);

const isUnreadableTemporaryResponse = (error: WorkOSFailure) =>
  error.cause?.name === "ParseError" &&
  isTemporaryStatus(error.cause.rawStatus);

// Common authentication logic
export const authenticateWorkOS = async (
  authToken: string | undefined,
): Promise<{
  session: SessionCookieData;
  sealedSession?: string;
} | null> => {
  if (!authToken) {
    return null;
  }

  try {
    let session = await authenticateAndGetWorkOSSession(authToken);

    if (!session) {
      const refreshResult = await refreshWorkOSSession(authToken);
      if (!refreshResult.authenticated && refreshResult.retryable) {
        throw new WorkOSUnavailableError(refreshResult.reason);
      }
      if (!refreshResult.authenticated || !refreshResult.sealedSession) {
        return null;
      }

      session = await authenticateAndGetWorkOSSession(
        refreshResult.sealedSession,
      );

      return session
        ? { session, sealedSession: refreshResult.sealedSession }
        : null;
    }

    return {
      session,
    };
  } catch (e) {
    const error = e as WorkOSFailure;
    APP_LOGGER.error({ err: error }, "authenticateWorkOS error");
    if (
      error instanceof WorkOSUnavailableError ||
      error instanceof GenericServerException ||
      error.message?.includes("ECONNREFUSED") ||
      error.message?.includes("ETIMEDOUT")
    ) {
      throw e;
    }
    if (isKeyFetchFailure(error) || isUnreadableTemporaryResponse(error)) {
      throw new WorkOSUnavailableError(error.message);
    }

    return null;
  }
};

/**
 * Refreshes an expired WorkOS session
 * @param authToken - Expired authentication token
 * @returns Refresh response containing a new sealed session if successful
 */
export const refreshWorkOSSession = async (authToken: string) => {
  const session = workos.userManagement.loadSealedSession({
    sessionData: authToken,
    cookiePassword: env.WORKOS_COOKIE_PASSWORD,
  });
  const refreshResponse = await session.refresh();

  return refreshResponse;
};

/**
 * Sets the WorkOS user context in the response locals
 * Also syncs the WorkOS user with the local user database
 * @param res - Response object
 * @param workOSUser - Authenticated WorkOS user
 */
export const setWorkOSUserContext = async (
  res: ResponseType,
  workOSUser: WorkOSUser,
) => {
  const organizationMemberships =
    await workos.userManagement.listOrganizationMemberships({
      userId: workOSUser.id,
    });
  const workOSRole = organizationMemberships.data[0]?.role.slug;
  const user = await syncWorkOSUser(workOSUser);

  res.locals.workosUser = workOSUser;
  res.locals.userRole = workOSRole;
  res.locals.user = user;
};

/**
 * Updates the WorkOS session cookie in the response
 * @param res - Response object
 * @param sealedSession - New sealed session data
 */
export const updateWorkOSCookie = (
  res: ResponseType,
  sealedSession: string,
) => {
  res.cookie("wos-session", sealedSession, workOSCookieConfig);
};

/**
 * Handles authentication failure by clearing the session cookie and returning an unauthorized response
 * @param res - Response object
 * @returns An unauthorized response with authentication failure message
 */
export const handleWorkOSAuthFailure = (res: ResponseType) => {
  res.clearCookie("wos-session", workOSCookieConfig);
  return res.status(httpStatus.UNAUTHORIZED).json(
    jsonResponse({
      success: false,
      message: AUTH_MESSAGES.AUTHENTICATION_FAILED,
      data: { authorizationUrl: env.WORKOS_AUTH_URL },
    }),
  );
};
