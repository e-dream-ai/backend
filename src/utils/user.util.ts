import {
  FindOptionsRelations,
  FindOptionsSelect,
  LessThan,
  QueryFailedError,
} from "typeorm";
import {
  AWS_COGNITO_APP_CLIENT_ID,
  cognitoIdentityProviderClient,
} from "clients/cognito.client";
import { ROLES } from "constants/role.constants";
import appDataSource from "database/app-data-source";
import { Invite, User, Vote } from "entities";
import type { User as WorkOSUser } from "@workos-inc/node";
import { Role } from "entities/Role.entity";
import {
  DAILY_USER_DEFAULT_QUOTA,
  DAILY_USER_QUOTA_RESET_UTC_HOUR,
  INTERACTIVE_QUOTA,
  MIN_USER_QUOTA,
} from "constants/user.constants";
import {
  AuthFlowType,
  InitiateAuthCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { fetchCognitoUser } from "controllers/auth.controller";
import { AUTH_MESSAGES } from "constants/messages/auth.constant";
import { VoteType } from "types/vote.types";
import {
  assertAccountActive,
  normalizeEmail,
  normalizedEmailCondition,
} from "./account-status.util";

/**
 * Repositories
 */
const userRepository = appDataSource.getRepository(User);
const roleRepository = appDataSource.getRepository(Role);
const voteRepository = appDataSource.getRepository(Vote);

export const authenticateUser = async ({
  username,
  password,
}: {
  username?: string;
  password?: string;
}) => {
  await assertAccountActive(username!);
  const command = new InitiateAuthCommand({
    AuthFlow: AuthFlowType.USER_PASSWORD_AUTH,
    ClientId: AWS_COGNITO_APP_CLIENT_ID,
    AuthParameters: {
      USERNAME: username!,
      PASSWORD: password!,
    },
  });

  const commandResponse = await cognitoIdentityProviderClient.send(command);
  const accessToken = commandResponse.AuthenticationResult?.AccessToken;
  const cognitoUser = await fetchCognitoUser(accessToken!);

  const user = await userRepository.findOne({
    where: { cognitoId: cognitoUser.id },
    relations: { role: true },
  });

  const token = commandResponse.AuthenticationResult;

  if (!user || !token) {
    throw new Error(AUTH_MESSAGES.INVALID_CREDENTIALS);
  }

  return { user, token };
};

export const getRoleSelectedColumns = (): FindOptionsSelect<Role> => {
  return {
    id: true,
    name: true,
    created_at: true,
    updated_at: true,
  };
};

export const getUserSelectedColumns = ({
  userEmail,
  includeCredits,
}: {
  userEmail?: boolean;
  includeCredits?: boolean;
} = {}): FindOptionsSelect<User> => {
  return {
    id: true,
    uuid: true,
    cognitoId: true,
    workOSId: true,
    name: true,
    description: true,
    avatar: true,
    nsfw: true,
    enableMarketingEmails: true,
    enableCreatingProprietaryDreams: true,
    quota: true,
    providerCreditsUsd: !!includeCredits,
    dailyQuotaUsd: !!includeCredits,
    last_login_at: true,
    last_client_ping_at: true,
    last_client_version: true,
    created_at: true,
    updated_at: true,
    deleted_at: true,
    email: userEmail,
  };
};

export const getUserFindOptionsRelations = (): FindOptionsRelations<User> => {
  return {
    role: true,
    currentDream: true,
    currentPlaylist: true,
    signupInvite: true,
  };
};

/**
 * Retrieves user identifier for s3 resources handling purposes
 * @param user - database user
 * @returns user identifier
 */
export const getUserIdentifier = (user: User) => {
  return user.cognitoId ?? user.uuid;
};

/**
 * Checks if the given user is an admin.
 * @param user The user object to check.
 * @returns True if the user is an admin, false otherwise.
 */
export const isAdmin = (user?: User): boolean =>
  user?.role?.name === ROLES.ADMIN_GROUP;

const syncedUserRelations: FindOptionsRelations<User> = {
  role: true,
  currentPlaylist: { user: true, displayedOwner: true },
  currentDream: {
    user: true,
    displayedOwner: true,
    endKeyframe: true,
    startKeyframe: true,
  },
};

const findSyncedUserByEmail = (email: string) =>
  userRepository.findOne({
    where: { email: normalizedEmailCondition(email) },
    relations: syncedUserRelations,
  });

const isUniqueEmailViolation = (error: unknown) => {
  if (!(error instanceof QueryFailedError)) {
    return false;
  }

  const { code, constraint } = error.driverError as {
    code?: string;
    constraint?: string;
  };

  return code === "23505" && constraint === "UQ_USER_EMAIL_LOWER";
};

/**
 * This function checks if a user with the same email as the provided `workOSUser` already exists in the database.
 * @param workOSUser - WorkOS user object to be synchronized.
 * @param roleSlug - (Optional) Slug of the role to be assigned to the new user.
 * @returns A Promise that resolves to the synchronized user.
 */
export const syncWorkOSUser = async (
  workOSUser: WorkOSUser,
  opts?: {
    invite?: Invite;
  },
) => {
  await assertAccountActive(workOSUser.email, workOSUser.id);

  const linkedUser = await userRepository.findOne({
    where: { workOSId: workOSUser.id },
    relations: syncedUserRelations,
  });

  if (linkedUser) {
    return linkedUser;
  }

  let user = await findSyncedUserByEmail(workOSUser.email);

  /**
   * Get user group role
   */
  const role = await roleRepository.findOneBy({ name: ROLES.USER_GROUP });
  const userRole = opts?.invite?.signupRole || role!;

  // If the user exists and does not have a workOSId, update it
  if (user && !user.workOSId) {
    /**
     * Update user on database and for response
     */
    await userRepository.update(user.id, {
      workOSId: workOSUser.id,
      role: userRole,
      signupInvite: opts?.invite,
      name: workOSUser.firstName,
      lastName: workOSUser.lastName,
    });
    user.workOSId = workOSUser.id;
    return user;
  }

  // If the user exists, return the existing user
  if (user) {
    return user;
  }

  // If the user does not exist, create a new user
  user = new User();
  user.workOSId = workOSUser.id;
  user.email = normalizeEmail(workOSUser.email);
  user.signupInvite = opts?.invite;
  user.role = userRole;
  user.name = workOSUser.firstName;
  user.lastName = workOSUser.lastName;

  try {
    return await userRepository.save(user);
  } catch (error) {
    if (!isUniqueEmailViolation(error)) {
      throw error;
    }

    const existingUser = await findSyncedUserByEmail(workOSUser.email);

    if (!existingUser) {
      throw error;
    }

    return existingUser;
  }
};

/**
 * Updates default user daily quota if is below it
 * @returns void
 */
export const setDailyUsersQuota = async () => {
  const users = await userRepository.find({
    where: { quota: LessThan(DAILY_USER_DEFAULT_QUOTA) },
  });

  for (const user of users) {
    await userRepository.update(user.id, { quota: DAILY_USER_DEFAULT_QUOTA });
  }
};

export const refillProviderCredits = async () => {
  await userRepository.query(
    `UPDATE "user" SET "providerCreditsUsd" = "dailyQuotaUsd" WHERE "dailyQuotaUsd" IS NOT NULL`,
  );
};

export const getNextQuotaResetAt = (now: Date = new Date()): Date => {
  const nextResetAt = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      DAILY_USER_QUOTA_RESET_UTC_HOUR,
      0,
      0,
      0,
    ),
  );

  if (now >= nextResetAt) {
    nextResetAt.setUTCDate(nextResetAt.getUTCDate() + 1);
  }

  return nextResetAt;
};

/**
 * Reduces the quota of a user by a given amount
 * @param user user whose quota is to be reduced
 * @param quotaToReduce amount by which to reduce the user's quota
 * @returns void
 */

/**
 * Fills a user's quota up to INTERACTIVE_QUOTA if it is currently below that.
 * Returns the resulting quota value.
 */
export const fillUserInteractiveQuota = async (
  user: User,
): Promise<bigint | number> => {
  // Use conditional DB update to avoid overwriting a quota that's already higher.
  // We can't trust user.quota here because socket.data.user is stale from connection time.
  const result = await userRepository
    .createQueryBuilder()
    .update(User)
    .set({ quota: INTERACTIVE_QUOTA })
    .where("id = :id AND quota < :quota", {
      id: user.id,
      quota: INTERACTIVE_QUOTA,
    })
    .execute();

  if (result.affected && result.affected > 0) {
    console.log(
      `fillUserInteractiveQuota: user ${user.uuid} quota filled to ${INTERACTIVE_QUOTA}`,
    );
    return INTERACTIVE_QUOTA;
  }

  // Quota was already >= INTERACTIVE_QUOTA, fetch current value from DB
  const freshUser = await userRepository.findOne({ where: { id: user.id } });
  return freshUser?.quota ?? INTERACTIVE_QUOTA;
};

export const reduceUserQuota = async (user: User, quotaToReduce: number) => {
  // ensures that the user's quota can't be negative
  const newQuota = Math.max(
    MIN_USER_QUOTA,
    (user.quota ?? MIN_USER_QUOTA) - quotaToReduce,
  );

  await userRepository.update(user.id, { quota: newQuota });
};

export const setUserLastClientPingAt = async (
  user: User,
  clientVersion?: string | null,
) => {
  const updateData: Partial<User> = {
    last_client_ping_at: new Date(),
  };

  if (clientVersion !== undefined) {
    updateData.last_client_version = clientVersion;
  }

  await userRepository.update(user.id, updateData);
};

export const resetUserLastClientPingAt = async (user: User) => {
  await userRepository.update(user.id, { last_client_ping_at: null });
};

export const setUserLastLoginAt = async (user: User) => {
  await userRepository.update(user.id, {
    last_login_at: new Date(),
    verified: true,
  });
};

/**
 * Retrieves the UUIDs of dreams that a user has downvoted
 *
 * @param user
 * @returns string[]
 */
export const getUserDownvotedDreams = async (user: User): Promise<string[]> => {
  /**
   * Get downvoted dreams
   */
  const downvotes = await voteRepository.find({
    where: { user: { id: user.id }, vote: VoteType.DOWNVOTE },
    relations: {
      dream: true,
    },
  });

  /**
   * Return uuids
   */
  const dislikes = downvotes.map((dv) => dv.dream.uuid);

  return dislikes;
};
