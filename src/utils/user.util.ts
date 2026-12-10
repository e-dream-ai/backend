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
  EmailNotVerifiedError,
  assertAccountActive,
  normalizedEmailCondition,
} from "./account-status.util";
import { findSessionUser } from "./session-user.util";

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

const findSyncedUserByEmail = (email: string) =>
  findSessionUser({ email: normalizedEmailCondition(email) });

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

export const getSignupRole = async (invite?: Invite | null): Promise<Role> =>
  invite?.signupRole ??
  roleRepository.findOneByOrFail({ name: ROLES.USER_GROUP });

const createUserFromWorkOS = async (
  workOSUser: WorkOSUser,
  invite?: Invite | null,
): Promise<User | undefined> => {
  const user = new User();
  user.workOSId = workOSUser.id;
  user.email = workOSUser.email;
  user.signupInvite = invite;
  user.role = await getSignupRole(invite);
  user.name = workOSUser.firstName;
  user.lastName = workOSUser.lastName;

  try {
    return await userRepository.save(user);
  } catch (error) {
    if (isUniqueEmailViolation(error)) return undefined;
    throw error;
  }
};

const linkWorkOSUser = async (
  user: User,
  workOSUser: WorkOSUser,
): Promise<User> => {
  if (!workOSUser.emailVerified) {
    throw new EmailNotVerifiedError();
  }

  if (!user.workOSId) {
    await userRepository.update(user.id, { workOSId: workOSUser.id });
    user.workOSId = workOSUser.id;
  }

  return user;
};

export const syncWorkOSUser = async (workOSUser: WorkOSUser): Promise<User> => {
  await assertAccountActive(workOSUser.email, workOSUser.id);

  const linkedUser = await findSessionUser({ workOSId: workOSUser.id });
  if (linkedUser) return linkedUser;

  const existingUser = await findSyncedUserByEmail(workOSUser.email);
  if (existingUser) return linkWorkOSUser(existingUser, workOSUser);

  const createdUser = await createUserFromWorkOS(workOSUser);
  if (createdUser) return createdUser;

  const concurrentUser = await findSyncedUserByEmail(workOSUser.email);
  if (!concurrentUser) {
    throw new Error("User could not be created or found by email");
  }

  return linkWorkOSUser(concurrentUser, workOSUser);
};

export const createSignedUpUser = async (
  workOSUser: WorkOSUser,
  invite?: Invite | null,
): Promise<User | undefined> => {
  await assertAccountActive(workOSUser.email, workOSUser.id);

  const existingUser = await findSyncedUserByEmail(workOSUser.email);
  if (existingUser) return undefined;

  return createUserFromWorkOS(workOSUser, invite);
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
 * Time of the latest change to any of the user's votes, or null if they never
 * voted. Counts soft-deleted rows and rows whose type changed away from
 * DOWNVOTE, so un-disliking moves it forward too: every vote write goes through
 * save(), which bumps updated_at, and a soft delete sets deleted_at.
 *
 * Any vote change counts, not only downvotes, since a row's earlier type is not
 * kept; an upvote may make the client refetch its dislikes needlessly, never
 * the other way around.
 *
 * @param user
 * @returns Date | null
 */
export const getUserVotesUpdatedAt = async (
  user: User,
): Promise<Date | null> => {
  const row = await voteRepository
    .createQueryBuilder("vote")
    .withDeleted()
    .select(
      "GREATEST(MAX(vote.updated_at), MAX(vote.deleted_at))",
      "updatedAt",
    )
    .where("vote.userId = :userId", { userId: user.id })
    .getRawOne<{ updatedAt: Date | string | null }>();

  const updatedAt = row?.updatedAt;
  return updatedAt ? new Date(updatedAt) : null;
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
