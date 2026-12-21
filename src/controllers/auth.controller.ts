import { cognitoIdentityProviderClient } from "clients/cognito.client";
import { UserAttributes } from "constants/aws/cognito.constant";
import {
  AUTH_ERROR_CODES,
  AUTH_MESSAGES,
  AuthErrorCode,
} from "constants/messages/auth.constant";
import httpStatus from "http-status";
import {
  CreatePasswordResetV2,
  MiddlewareUser,
  UserCallbackV2,
  UserLoginCredentials,
  UserLoginCredentialsV2,
  UserLoginWithEmailVerificationV2,
  UserMagicLoginCredentialsV2,
  UserSignUpCredentialsV2,
} from "types/auth.types";
import {
  handleNotFound,
  handleWorkosAuthenticatedResponse,
  handleWorkosError,
  jsonResponse,
} from "utils/responses.util";
import { GetUserCommand } from "@aws-sdk/client-cognito-identity-provider";
import { Playlist } from "entities";
import { APP_LOGGER } from "shared/logger";
import type { RequestType, ResponseType } from "types/express.types";
import { consumeInvite, findUsableInvite } from "utils/invite.util";
import { isFeatureActive } from "utils/feature.util";
import { FEATURES } from "constants/feature.constants";
import {
  isAdmin,
  setUserLastLoginAt,
  createSignedUpUser,
  getSignupRole,
  syncWorkOSUser,
} from "utils/user.util";
import {
  getSealedSessionId,
  workos,
  workOSCookieConfig,
} from "utils/workos.util";
import {
  assertAccountActive,
  isAccountDeleted,
} from "utils/account-status.util";
import env from "shared/env";
import {
  // GenericServerException,
  RefreshSessionFailureReason,
} from "@workos-inc/node";
import { tracker } from "clients/google-analytics";
import {
  applySimulatedAuthFailure,
  applySimulatedAuthFailureForMagicValidate,
} from "utils/simulate-auth-failure.util";
import {
  findOnePlaylistWithoutItems,
  getPlaylistSelectedColumns,
  computePlaylistThumbnailRecursive,
} from "utils/playlist.util";
import {
  transformUserWithSignedUrls,
  transformDreamWithSignedUrls,
  transformCurrentPlaylistWithSignedUrls,
} from "utils/transform.util";
import { setUserDefaultPlaylist } from "utils/socket.util";
import { findSessionUser } from "utils/session-user.util";
import { disconnectRoom, getSessionRoom } from "socket/io";

const getWorkOSUserLogContext = (
  workOSUser?: {
    id?: string;
    email?: string | null;
  } | null,
) => ({
  workosUserId: workOSUser?.id,
  workosUserEmail: workOSUser?.email ?? undefined,
});

const logWorkOS = (payload: Record<string, unknown>) => {
  if (!env.WORKOS_DEBUG_LOGGING) return;
  APP_LOGGER.info({ msg: "WorkOS reply", ...payload });
};

const logWorkOSReply = ({
  action,
  email,
  response,
}: {
  action: string;
  email?: string;
  response: {
    user?: {
      id?: string;
      email?: string | null;
    } | null;
    sealedSession?: string | null;
    accessToken?: string | null;
    organizationId?: string | null;
    authenticationMethod?: unknown;
    impersonator?: {
      email?: string | null;
    } | null;
    reason?: string | null;
    authenticated?: boolean;
    id?: string;
    expiresAt?: string | Date;
  };
}) => {
  logWorkOS({
    action,
    email,
    ...getWorkOSUserLogContext(response.user),
    authenticated: response.authenticated,
    reason: response.reason ?? undefined,
    hasSealedSession: Boolean(response.sealedSession),
    hasAccessToken: Boolean(response.accessToken),
    organizationId: response.organizationId ?? undefined,
    authenticationMethod: response.authenticationMethod,
    impersonatorEmail: response.impersonator?.email ?? undefined,
    workosResponseId: response.id,
    expiresAt: response.expiresAt,
  });
};

/**
 * Fetch user from aws cognito
 *
 * @param {string} access_token - user access token
 *
 * @returns {MiddlewareUser} Returns middleware user
 *
 */
export const fetchCognitoUser = async (accessToken: string) => {
  const command = new GetUserCommand({
    AccessToken: accessToken,
  });
  const commandResponse = await cognitoIdentityProviderClient.send(command);
  const email = commandResponse.UserAttributes?.find(
    (userAttribute) => userAttribute.Name === UserAttributes.EMAIL,
  )?.Value;

  if (email) await assertAccountActive(email);

  return {
    id: commandResponse.Username,
    email: email,
    username: email,
  } as MiddlewareUser;
};

/**
 * Fetch user by cognito id
 *
 * @param {string} cognitoId - cognitoId
 *
 * @returns {User} Returns user
 *
 */
export const fetchUserByCognitoId = (cognitoId: string) =>
  findSessionUser({ cognitoId });

/**
 * Fetch user by id
 *
 * @param {string} id - user id
 *
 * @returns {User} Returns user
 *
 */
export const fetchUserById = (id: number) => findSessionUser({ id });

/**
 * Handles current user
 *
 * @param {RequestType} req - Request object
 * @param {ResponseType} res - Response object
 *
 * @returns {Response} Returns response with user data
 * OK 200 - user fetched
 * BAD_REQUEST 400 - error fetching user
 *
 */
export const handleUser = async (
  req: RequestType<UserLoginCredentials>,
  res: ResponseType,
) => {
  const user = res.locals.user!;

  // Transform user to include signed URLs
  const transformedUser = await transformUserWithSignedUrls(user);

  return res
    .status(httpStatus.OK)
    .json(jsonResponse({ success: true, data: { user: transformedUser } }));
};

/**
 * Handles current user dream
 *
 * @param {RequestType} req - Request object
 * @param {ResponseType} res - Response object
 *
 * @returns {Response} Returns response with dream data
 * OK 200 - dream fetched
 * BAD_REQUEST 400 - error fetching dream
 *
 */
export const handleCurrentUserDream = async (
  req: RequestType<UserLoginCredentials>,
  res: ResponseType,
) => {
  const currentDream = res.locals.user?.currentDream;

  const transformedDream = currentDream
    ? await transformDreamWithSignedUrls(currentDream)
    : null;

  return res
    .status(httpStatus.OK)
    .json(jsonResponse({ success: true, data: { dream: transformedDream } }));
};

/**
 * Handles current user playlist
 *
 * @param {RequestType} req - Request object
 * @param {ResponseType} res - Response object
 *
 * @returns {Response} Returns response with playlist data
 * OK 200 - playlist fetched
 * BAD_REQUEST 400 - error fetching playlist
 *
 */
export const handleCurrentUserPlaylist = async (
  req: RequestType<UserLoginCredentials>,
  res: ResponseType,
) => {
  const user = res.locals.user!;
  const isUserAdmin = isAdmin(user);
  const currentPlaylist = user?.currentPlaylist;
  let playlist: Playlist | null = null;

  if (currentPlaylist) {
    playlist = await findOnePlaylistWithoutItems({
      where: { uuid: currentPlaylist?.uuid },
      select: getPlaylistSelectedColumns({ featureRank: true }),
    });

    if (playlist && !playlist.thumbnail) {
      const fallbackThumbnail = await computePlaylistThumbnailRecursive(
        playlist.id,
        {
          userId: user.id,
          isAdmin: isUserAdmin,
          nsfw: user?.nsfw,
          onlyProcessedDreams: true,
          rootPlaylistNsfw: playlist.nsfw,
        },
      );
      if (fallbackThumbnail) {
        playlist.thumbnail = fallbackThumbnail;
      }
    }
  }

  const transformedPlaylist = playlist
    ? await transformCurrentPlaylistWithSignedUrls(playlist)
    : null;

  return res
    .status(httpStatus.OK)
    .json(
      jsonResponse({ success: true, data: { playlist: transformedPlaylist } }),
    );
};

/**
 * Handles callbacks from WorkOS authkit
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 *
 */
export const handleWorkOSCallback = async (
  req: RequestType<unknown, UserCallbackV2>,
  res: ResponseType,
) => {
  const code = req.query.code!;
  try {
    const workOSResponse = await workos.userManagement.authenticateWithCode({
      code: code,
      clientId: env.WORKOS_CLIENT_ID,
      session: {
        sealSession: true,
        cookiePassword: env.WORKOS_COOKIE_PASSWORD,
      },
    });

    logWorkOSReply({
      action: "authenticateWithCode",
      response: workOSResponse,
    });

    const { user: workOSUser, sealedSession } = workOSResponse;
    if (!workOSUser) {
      return handleNotFound(req as RequestType, res);
    }

    const user = await syncWorkOSUser(workOSUser);

    res.cookie("wos-session", sealedSession, workOSCookieConfig);

    await setUserLastLoginAt(user);

    return handleWorkosAuthenticatedResponse(req as RequestType, res, {
      sealedSession,
      user,
    });
  } catch (error) {
    return handleWorkosError(error, req as RequestType, res);
  }
};

/**
 * Handles login with email and password
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - user logged in
 * BAD_REQUEST 400 - error logging in user
 *
 */
export const loginWithPassword = async (
  req: RequestType<UserLoginCredentialsV2>,
  res: ResponseType,
) => {
  const email = req.body.email!;
  const password = req.body.password!;

  try {
    await assertAccountActive(email);
    const workOSResponse = await workos.userManagement.authenticateWithPassword(
      {
        clientId: env.WORKOS_CLIENT_ID,
        email: email,
        password: password,
        session: {
          sealSession: true,
          cookiePassword: env.WORKOS_COOKIE_PASSWORD,
        },
      },
    );

    logWorkOSReply({
      action: "authenticateWithPassword",
      email,
      response: workOSResponse,
    });

    const { user: workOSUser, sealedSession } = workOSResponse;

    if (!workOSUser) {
      return handleNotFound(req, res);
    }

    res.cookie("wos-session", sealedSession, workOSCookieConfig);

    const user = await syncWorkOSUser(workOSUser);

    await setUserLastLoginAt(user);

    return handleWorkosAuthenticatedResponse(req as RequestType, res, {
      sealedSession,
      user,
    });
  } catch (error) {
    return handleWorkosError(error, req as RequestType, res);
  }
};

/**
 * Handles login with email and code sent to email.
 * If no code is provided, an email is sent with a new code.
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - user logged in
 * BAD_REQUEST 400 - error logging in user
 *
 */
export const loginWithMagicAuth = async (
  req: RequestType<UserMagicLoginCredentialsV2>,
  res: ResponseType,
) => {
  const email = req.body.email!;
  const code = req.body.code;
  try {
    if (!code && (await isAccountDeleted(email))) {
      return res.status(httpStatus.OK).json(
        jsonResponse({
          success: true,
          message: AUTH_MESSAGES.SENT_CODE_TO_EMAIL,
        }),
      );
    }
    await assertAccountActive(email);
    const simulated = applySimulatedAuthFailureForMagicValidate(
      res as ResponseType,
    );
    if (simulated !== null) return simulated;

    if (code) {
      // Authenticate using the code
      const workOSResponse =
        await workos.userManagement.authenticateWithMagicAuth({
          clientId: env.WORKOS_CLIENT_ID,
          code: code,
          email: email,
          session: {
            sealSession: true,
            cookiePassword: env.WORKOS_COOKIE_PASSWORD,
          },
        });

      logWorkOSReply({
        action: "authenticateWithMagicAuth",
        email,
        response: workOSResponse,
      });

      const { user: workOSUser, sealedSession } = workOSResponse;

      if (!workOSUser) {
        return handleNotFound(req, res);
      }

      res.cookie("wos-session", sealedSession, workOSCookieConfig);

      const user = await syncWorkOSUser(workOSUser);

      await setUserLastLoginAt(user);

      return handleWorkosAuthenticatedResponse(req as RequestType, res, {
        sealedSession,
        user,
      });
    } else {
      /**
       * Verify if user exists
       */
      const users = await workos.userManagement.listUsers({
        email,
      });

      if (users.data.length === 0) {
        return res.status(httpStatus.BAD_REQUEST).json(
          jsonResponse({
            success: false,
            message: AUTH_MESSAGES.USER_NOT_FOUND,
            errorCode: AUTH_ERROR_CODES.USER_NOT_FOUND,
          }),
        );
      }

      /**
       * Request a code to be sent by email
       */
      const workOSResponse = await workos.userManagement.createMagicAuth({
        email,
      });

      logWorkOSReply({
        action: "createMagicAuth",
        email,
        response: workOSResponse,
      });

      return res.status(httpStatus.OK).json(
        jsonResponse({
          success: true,
          message: AUTH_MESSAGES.SENT_CODE_TO_EMAIL,
        }),
      );
    }
  } catch (error) {
    return handleWorkosError(error, req as RequestType, res);
  }
};

/**
 * Handles logout
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - user logged out
 * BAD_REQUEST 400 - error logging out user
 *
 */
export const logout = async (req: RequestType, res: ResponseType) => {
  const authHeader = req.headers.authorization?.split("Bearer ")[1];
  const authToken = authHeader || req.cookies["wos-session"];
  res.clearCookie("wos-session", workOSCookieConfig);

  try {
    if (authToken) {
      const sessionId = await getSealedSessionId(authToken);
      if (sessionId) disconnectRoom(getSessionRoom(sessionId));

      const session = await workos.userManagement.loadSealedSession({
        sessionData: authToken,
        cookiePassword: env.WORKOS_COOKIE_PASSWORD,
      });

      const logoutUrl = await session.getLogoutUrl();

      logWorkOS({
        action: "getLogoutUrl",
        hasLogoutUrl: Boolean(logoutUrl),
      });

      await fetch(logoutUrl);

      return res.status(httpStatus.OK).json(
        jsonResponse({
          success: true,
          message: AUTH_MESSAGES.USER_LOGGED_OUT,
        }),
      );
    } else {
      return res.status(httpStatus.OK).json(
        jsonResponse({
          success: true,
          message: AUTH_MESSAGES.USER_LOGGED_OUT,
        }),
      );
    }
  } catch (error) {
    return handleWorkosError(error, req as RequestType, res);
  }
};

/**
 * Handles token refresh
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - token was successfully refreshed
 * BAD_REQUEST 400 - error refreshing token
 *
 */
export const refreshWorkOS = async (req: RequestType, res: ResponseType) => {
  const simulatedAuthFailure = applySimulatedAuthFailure(res, "refreshWorkOS");
  if (simulatedAuthFailure) {
    return simulatedAuthFailure;
  }

  const authHeader = req.headers.authorization?.split("Bearer ")[1];
  const authToken = authHeader || req.cookies["wos-session"];

  try {
    const session = await workos.userManagement.loadSealedSession({
      sessionData: authToken,
      cookiePassword: env.WORKOS_COOKIE_PASSWORD,
    });

    const refreshResponse = await session.refresh();

    logWorkOSReply({
      action: "refreshSession",
      response: {
        ...refreshResponse,
        user:
          refreshResponse.authenticated && "session" in refreshResponse
            ? refreshResponse.session?.user
            : undefined,
      },
    });

    const authenticated = refreshResponse.authenticated;

    if (authenticated && refreshResponse?.sealedSession) {
      const { sealedSession, session: refreshedSession } = refreshResponse;

      const user = await syncWorkOSUser(refreshedSession!.user!);

      // Set the sealed session in a cookie
      res.cookie("wos-session", sealedSession, workOSCookieConfig);

      return handleWorkosAuthenticatedResponse(req as RequestType, res, {
        sealedSession,
        user,
      });
    } else if (!authenticated && refreshResponse?.reason) {
      const reason = refreshResponse?.reason ?? "";

      // Lookup table: maps every known WorkOS RefreshSessionFailureReason to a
      // human-readable message and a stable machine-readable errorCode.
      const REFRESH_FAILURE_MAP: Partial<
        Record<
          RefreshSessionFailureReason,
          { message: string; errorCode: AuthErrorCode }
        >
      > = {
        [RefreshSessionFailureReason.INVALID_GRANT]: {
          message: AUTH_MESSAGES.EXPIRED_TOKEN,
          errorCode: AUTH_ERROR_CODES.SESSION_EXPIRED,
        },
        [RefreshSessionFailureReason.INVALID_SESSION_COOKIE]: {
          message: AUTH_MESSAGES.INVALID_TOKEN,
          errorCode: AUTH_ERROR_CODES.SESSION_INVALID,
        },
        [RefreshSessionFailureReason.NO_SESSION_COOKIE_PROVIDED]: {
          message: AUTH_MESSAGES.INVALID_TOKEN,
          errorCode: AUTH_ERROR_CODES.NO_SESSION,
        },
        [RefreshSessionFailureReason.MFA_ENROLLMENT]: {
          message: AUTH_MESSAGES.AUTHENTICATION_FAILED,
          errorCode: AUTH_ERROR_CODES.MFA_ENROLLMENT_REQUIRED,
        },
        [RefreshSessionFailureReason.SSO_REQUIRED]: {
          message: AUTH_MESSAGES.AUTHENTICATION_FAILED,
          errorCode: AUTH_ERROR_CODES.SSO_REQUIRED,
        },
      };

      const { message, errorCode } = REFRESH_FAILURE_MAP[
        reason as RefreshSessionFailureReason
      ] ?? {
        message: AUTH_MESSAGES.EXPIRED_TOKEN,
        errorCode: AUTH_ERROR_CODES.SESSION_EXPIRED,
      };

      return res.status(httpStatus.BAD_REQUEST).json(
        jsonResponse({
          success: false,
          message,
          errorCode,
        }),
      );
    }

    // Authenticated is false but no reason was provided — unexpected WorkOS state.
    return res.status(httpStatus.BAD_REQUEST).json(
      jsonResponse({
        success: false,
        message: AUTH_MESSAGES.UNEXPECTED_ERROR,
        errorCode: AUTH_ERROR_CODES.UNKNOWN,
      }),
    );
  } catch (error) {
    return handleWorkosError(error, req as RequestType, res);
  }
};

/**
 * Handles the signup
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - user created
 * BAD_REQUEST 400 - error creating user
 *
 */
export const handleSignUpV2 = async (
  req: RequestType<UserSignUpCredentialsV2>,
  res: ResponseType,
) => {
  try {
    // const password = req.body.password!;
    const { email, firstname, lastname, code } = req.body;
    await assertAccountActive(email!);
    const users = await workos.userManagement.listUsers({
      email,
    });

    if (users.data.length > 0) {
      // Handle user already exists
      return res.status(httpStatus.BAD_REQUEST).json(
        jsonResponse({
          success: false,
          message: AUTH_MESSAGES.USER_ALREADY_EXISTS,
        }),
      );
    }

    const invite = code ? await findUsableInvite(code) : null;
    const isSignupCodeActive = await isFeatureActive(FEATURES.SIGNUP_WITH_CODE);
    const respondInvalidInvite = () =>
      res.status(httpStatus.BAD_REQUEST).json(
        jsonResponse({
          success: false,
          message: AUTH_MESSAGES.INVALID_INVITE,
        }),
      );

    if (isSignupCodeActive && code && !invite) {
      return respondInvalidInvite();
    }

    /**
     * create workos user
     */
    const workOSUser = await workos.userManagement.createUser({
      email: email!,
      // password: password!,
      firstName: firstname!,
      lastName: lastname!,
      emailVerified: false,
    });

    logWorkOSReply({
      action: "createUser",
      email,
      response: {
        user: workOSUser,
      },
    });

    if (invite && !(await consumeInvite(invite))) {
      await workos.userManagement.deleteUser(workOSUser.id);
      return respondInvalidInvite();
    }

    /**
     * Email the code. The page that asks for it signs the user in with
     * authenticateWithMagicAuth, which takes only a Magic Auth code and not the
     * code of sendVerificationEmail. Signing in with it also verifies the email.
     */
    await workos.userManagement.createMagicAuth({ email: email! });

    logWorkOS({
      action: "createMagicAuth",
      email,
      workosUserId: workOSUser.id,
    });

    const userRole = await getSignupRole(invite);

    // send invitation email to bind user to org with a role
    await workos.userManagement.createOrganizationMembership({
      userId: workOSUser.id,
      organizationId: env.WORKOS_ORGANIZATION_ID,
      roleSlug: userRole.name,
    });

    logWorkOS({
      action: "createOrganizationMembership",
      email,
      workosUserId: workOSUser.id,
      organizationId: env.WORKOS_ORGANIZATION_ID,
      roleSlug: userRole.name,
    });

    const user = await createSignedUpUser(workOSUser, invite);

    if (user) {
      tracker.sendEventWithRequestContext(
        res,
        user.uuid,
        "USER_NEW_SIGNUP",
        {},
      );

      await setUserDefaultPlaylist(
        user,
        invite?.code.toUpperCase() === "SHEEP"
          ? env.SHEEP_PLAYLIST_UUID
          : env.DESIGNED_PLAYLIST_UUID,
      );
    }

    // eslint-disable-next-line no-unassigned-vars -- assigned by the code that is commented out below
    let pendingAuthenticationToken: string | undefined;

    /**
     * Force to send invite to get pendingAuthenticationToken to use it on loginWithEmailVerification
     * https://workos.com/docs/reference/user-management/authentication/email-verification
     */
    // try {
    //   await workos.userManagement.authenticateWithPassword({
    //     clientId: env.WORKOS_CLIENT_ID,
    //     email: email!,
    //     password: password!,
    //     session: {
    //       sealSession: true,
    //       cookiePassword: env.WORKOS_COOKIE_PASSWORD,
    //     },
    //   });
    // } catch (error) {
    //   if (error instanceof GenericServerException) {
    //     const rawData = error.rawData as Record<string, unknown>;
    //     pendingAuthenticationToken =
    //       "pending_authentication_token" in rawData &&
    //       typeof rawData.pending_authentication_token === "string"
    //         ? rawData.pending_authentication_token
    //         : undefined;
    //   }
    // }

    return res.status(httpStatus.OK).json(
      jsonResponse({
        success: true,
        message: AUTH_MESSAGES.USER_CREATED,
        data: { pendingAuthenticationToken },
      }),
    );
  } catch (error) {
    return handleWorkosError(error, req as RequestType, res);
  }
};

/**
 * Handles create password reset
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - created password reset
 * BAD_REQUEST 400 - error creating password reset
 *
 */
export const handleCreatePasswordReset = async (
  req: RequestType<CreatePasswordResetV2>,
  res: ResponseType,
) => {
  try {
    const email = req.body.email!;

    if (!(await isAccountDeleted(email))) {
      await workos.userManagement.createPasswordReset({ email });
    }

    logWorkOS({
      action: "createPasswordReset",
      email,
    });

    return res.status(httpStatus.OK).json(
      jsonResponse({
        success: true,
        message: AUTH_MESSAGES.PASSWORD_RESET_CREATED,
      }),
    );
  } catch (error) {
    return handleWorkosError(error, req, res);
  }
};

/**
 * Handles login with email verification
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - user logged in
 * BAD_REQUEST 400 - error on email verification
 *
 */
export const loginWithEmailVerification = async (
  req: RequestType<UserLoginWithEmailVerificationV2>,
  res: ResponseType,
) => {
  try {
    const code = req.body.code!;
    const pendingAuthenticationToken = req.body.pendingAuthenticationToken!;

    const workOSResponse =
      await workos.userManagement.authenticateWithEmailVerification({
        clientId: env.WORKOS_CLIENT_ID,
        code,
        pendingAuthenticationToken,
      });

    logWorkOSReply({
      action: "authenticateWithEmailVerification",
      response: workOSResponse,
    });

    const { sealedSession, user: workOSUser } = workOSResponse;

    const user = await syncWorkOSUser(workOSUser);

    return handleWorkosAuthenticatedResponse(req, res, {
      sealedSession,
      user,
    });
  } catch (error) {
    return handleWorkosError(error, req, res);
  }
};
