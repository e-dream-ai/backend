import { getOwnerId } from "utils/ownership.util";
import { findAndCountRecords } from "utils/find-and-count.util";
import { Dream, FeedItem, PlaylistItem, User, Vote } from "entities";
import appDataSource from "database/app-data-source";
import { FindOptionsSelect, FindOptionsWhere, ILike } from "typeorm";
import { validate as isUuid } from "uuid";
import { getUserSelectedColumns } from "./user.util";
import { FeedItemType } from "types/feed-item.types";
import { APP_LOGGER } from "shared/logger";
import { VOTE_FIELDS, VoteType } from "types/vote.types";
import { DreamMediaType, DreamStatusType } from "types/dream.types";
import { getKeyframeSelectedColumns } from "./keyframe.util";
import { getPlaylistFindOptionsWhere } from "./playlist.util";
import { whereVisible } from "./visibility.util";
import {
  parsePromptJson,
  getAlgorithmFromPrompt,
  isValidAlgorithm,
  mapAlgorithmToQueue,
  PromptCarrier,
} from "./prompt.util";
import { queueWorkerJob, queueVideoIngestJob } from "./worker-queue.util";
import { getModelById } from "constants/models.constants";
import { calculateJobCostUsd, InvalidJobParamsError } from "./cost.util";
import {
  JobParams,
  assertSourceDreamsVisible,
  buildJobParams,
} from "./job-params.util";
import { PROVIDERS } from "types/model.types";
import {
  InsufficientCreditsError,
  resolveProviderKeyDecision,
  refundProviderCredits,
} from "services/provider-credit.service";
import { emitDreamJobStatus } from "services/job-progress.service";

const dreamRepository = appDataSource.getRepository(Dream);
const feedRepository = appDataSource.getRepository(FeedItem);
const voteRepository = appDataSource.getRepository(Vote);
const playlistItemRepository = appDataSource.getRepository(PlaylistItem);

export const QUEUE_FAILURE_MESSAGE =
  "Could not queue this dream for rendering. Please try again.";

export const failDreamWithError = async (dream: Dream, message: string) => {
  await dreamRepository.update(
    { uuid: dream.uuid },
    { status: DreamStatusType.FAILED, error: message },
  );
  await emitDreamJobStatus({
    userId: getOwnerId(dream),
    dreamUuid: dream.uuid,
    status: DreamStatusType.FAILED,
  });
};

export const refundReservedDreamCost = async (
  dreamUuid: string,
  userId: number,
): Promise<void> => {
  const refundedUsd = await appDataSource.transaction(async (manager) => {
    const dream = await manager.findOne(Dream, {
      where: { uuid: dreamUuid },
      select: { id: true, reservedCostUsd: true },
      lock: { mode: "pessimistic_write" },
    });
    if (!dream || dream.reservedCostUsd == null) return null;
    const reserved = dream.reservedCostUsd;

    await refundProviderCredits(userId, reserved, manager);
    await manager.update(Dream, { id: dream.id }, { reservedCostUsd: null });
    return reserved;
  });

  if (refundedUsd != null && refundedUsd > 0) {
    APP_LOGGER.info(
      `Refunded reserved cost of $${refundedUsd} for dream ${dreamUuid}`,
    );
  }
};

export const canViewDream = async (
  viewer: User,
  uuid: unknown,
): Promise<boolean> =>
  typeof uuid === "string" &&
  isUuid(uuid) &&
  dreamRepository.exists({ where: whereVisible<Dream>(viewer, { uuid }) });

export const resolveDreamQueue = (dream: PromptCarrier): string | null => {
  const promptJson = parsePromptJson(dream);
  if (!promptJson) return null;

  const algorithm = getAlgorithmFromPrompt(promptJson);
  if (!algorithm || !isValidAlgorithm(algorithm)) return null;

  return mapAlgorithmToQueue(algorithm) ?? null;
};

export const getIdleDreamStatus = (
  dream: Pick<Dream, "video">,
): DreamStatusType =>
  dream.video ? DreamStatusType.PROCESSED : DreamStatusType.NONE;

export const processDreamRequest = async (
  dream: Dream,
  previousStatus: string = getIdleDreamStatus(dream),
) => {
  const promptJson = parsePromptJson(dream);

  if (promptJson) {
    const algorithm = getAlgorithmFromPrompt(promptJson);

    if (algorithm && isValidAlgorithm(algorithm)) {
      const queueName = mapAlgorithmToQueue(algorithm);

      if (queueName) {
        APP_LOGGER.info(
          `Processing dream ${dream.uuid} with algorithm ${algorithm}`,
        );

        let useGlobalKey = true;
        let chargedUsd: number | null = null;
        let jobParams: JobParams;
        try {
          jobParams = buildJobParams(algorithm, promptJson);
          await assertSourceDreamsVisible(getOwnerId(dream), jobParams);

          const model = getModelById(algorithm);
          if (model?.provider === PROVIDERS.FAL && model.pricing) {
            const costUsd = calculateJobCostUsd(algorithm, {
              durationSec:
                typeof jobParams.duration === "number"
                  ? jobParams.duration
                  : undefined,
              imageSize:
                typeof jobParams.size === "string" ? jobParams.size : undefined,
              creativity:
                typeof jobParams.creativity === "string"
                  ? jobParams.creativity
                  : undefined,
            });
            useGlobalKey = await resolveProviderKeyDecision({
              userId: getOwnerId(dream),
              provider: PROVIDERS.FAL,
              costUsd: costUsd!,
            });
            if (useGlobalKey) chargedUsd = costUsd;
          }
        } catch (error) {
          if (
            error instanceof InsufficientCreditsError ||
            error instanceof InvalidJobParamsError
          ) {
            await failDreamWithError(dream, error.message);
            return {
              status: "rejected",
              errorCode: error.code,
              isPromptBased: true,
            };
          }
          throw error;
        }

        const jobData = {
          ...jobParams,
          dream_uuid: dream.uuid,
          user_id: getOwnerId(dream),
          use_global_key: useGlobalKey,
          infinidream_algorithm: algorithm,
          auto_upload: true,
          previous_dream_status: previousStatus,
        };

        let result;
        try {
          result = await queueWorkerJob(queueName, jobData);
        } catch (queueError) {
          APP_LOGGER.error(
            { err: queueError },
            `queueWorkerJob threw for dream ${dream.uuid}`,
          );
          if (chargedUsd != null) {
            await refundProviderCredits(getOwnerId(dream), chargedUsd);
          }
          throw queueError;
        }

        if (result.success) {
          if (chargedUsd != null) {
            await dreamRepository.update(
              { uuid: dream.uuid },
              { reservedCostUsd: chargedUsd },
            );
          }
          return { id: result.jobId, status: "queued", isPromptBased: true };
        }

        APP_LOGGER.error(
          `Failed to queue worker job for dream ${dream.uuid}: ${result.error}`,
        );
        if (chargedUsd != null) {
          await refundProviderCredits(getOwnerId(dream), chargedUsd);
        }
        return { status: "failed", isPromptBased: true };
      }
    } else {
      APP_LOGGER.warn(
        `Unsupported algorithm ${algorithm} for dream ${dream.uuid}, falling back to video service`,
      );
    }
  }

  // Skip processing if there's no file to process
  if (!dream.original_video) {
    APP_LOGGER.info(
      `Skipping processing for dream ${dream.uuid}: no file or prompt provided`,
    );
    return { status: "skipped", isPromptBased: false };
  }

  const extension = getFileExtension(dream.original_video || "");
  const mediaType = dream.mediaType ?? DreamMediaType.VIDEO;
  const jobType = mediaType === DreamMediaType.IMAGE ? "image" : "video";

  APP_LOGGER.info(
    `Processing dream ${dream.uuid} with mediaType ${mediaType} via videoingest queue (${jobType})`,
  );

  const result = await queueVideoIngestJob({
    type: jobType,
    user_id: getOwnerId(dream),
    dream_uuid: dream.uuid,
    extension,
  });

  if (result.success) {
    return { id: result.jobId, status: "queued", isPromptBased: false };
  } else {
    APP_LOGGER.error(
      `Failed to queue videoingest job for dream ${dream.uuid}: ${result.error}`,
    );
    return { status: "failed", isPromptBased: false };
  }
};

/**
 * Send dream md5 process request via videoingest queue
 */
export const processDreamMd5Request = async (dream: Dream) => {
  return queueVideoIngestJob({
    type: "md5",
    dream_uuid: dream.uuid,
  });
};

/**
 * Send dream filmstrip process request via videoingest queue
 */
export const processDreamFilmstripRequest = async (dream: Dream) => {
  return queueVideoIngestJob({
    type: "filmstrip",
    dream_uuid: dream.uuid,
  });
};

export const getDreamSelectedColumns = ({
  originalVideo,
  featureRank,
  playlistItems,
  startKeyframe,
  endKeyframe,
  filmstrip = true,
}: {
  originalVideo?: boolean;
  featureRank?: boolean;
  playlistItems?: boolean;
  startKeyframe?: boolean;
  endKeyframe?: boolean;
  filmstrip?: boolean;
} = {}): FindOptionsSelect<Dream> => {
  return {
    id: true,
    userId: true,
    uuid: true,
    name: true,
    video: true,
    thumbnail: true,
    upvotes: true,
    downvotes: true,
    activityLevel: true,
    status: true,
    mediaType: true,
    processedVideoSize: true,
    processedVideoFrames: true,
    processedVideoFPS: true,
    processedMediaWidth: true,
    processedMediaHeight: true,
    render_duration: true,
    nsfw: true,
    hidden: true,
    filmstrip: filmstrip,
    description: true,
    error: true,
    prompt: true,
    sourceUrl: true,
    ccbyLicense: true,
    md5: true,
    processed_at: true,
    created_at: true,
    updated_at: true,
    deleted_at: true,
    original_video: originalVideo,
    featureRank: featureRank,
    playlistItems: playlistItems,
    user: getUserSelectedColumns(),
    displayedOwner: getUserSelectedColumns(),
    startKeyframe: startKeyframe ? getKeyframeSelectedColumns() : undefined,
    endKeyframe: endKeyframe ? getKeyframeSelectedColumns() : undefined,
  };
};

export const getFileExtension = (fileName: string): string => {
  const dotIndex = fileName.lastIndexOf(".");
  if (dotIndex !== -1) {
    return fileName.slice(dotIndex + 1).toLowerCase();
  } else {
    return ""; // No extension found
  }
};

/**
 * finds one dream
 * @param where - where conditions
 * @param select - columns to select
 * @returns {Dream} dream
 */
export const findOneDream = async ({
  where,
  select,
}: {
  where: FindOptionsWhere<Dream> | FindOptionsWhere<Dream>[];
  select: FindOptionsSelect<Dream>;
}): Promise<Dream | null> => {
  const dream = await dreamRepository.findOne({
    where: where,
    select: select,
  });

  return dream;
};

export const createFeedItem = async (dream: Dream) => {
  /**
   * create feed item when dream is created
   */
  let feedItem = await feedRepository.findOne({
    where: { dreamItem: { uuid: dream.uuid } },
  });

  if (!feedItem) {
    feedItem = new FeedItem();
    feedItem.type = FeedItemType.DREAM;
    feedItem.user = appDataSource
      .getRepository(User)
      .create({ id: getOwnerId(dream) });
    feedItem.dreamItem = dream;
    await feedRepository.save(feedItem);
  }

  return feedItem;
};

/**
 * Fetches playlist items for a dream
 *
 * @param dreamUUID UUID of the dream to fetch playlist items for
 * @param userId id of the current user
 * @param isAdmin Boolean to verify if user is an admin
 * @returns Array of playlist items the user has permission to see
 */
export const findDreamPlaylistItems = async (
  dreamUUID: string,
  userId: number,
  isAdmin: boolean,
): Promise<PlaylistItem[]> => {
  return await playlistItemRepository.find({
    where: {
      dreamItem: {
        uuid: dreamUUID,
      },
      playlist: getPlaylistFindOptionsWhere(userId, isAdmin),
    },
    relations: {
      playlist: { user: true, displayedOwner: true },
    },
  });
};

/**
 * handle vote dream
 * @param dream - dream should include contain user data
 */
export const handleVoteDream = async ({
  dream,
  user,
  voteType,
}: {
  dream: Dream;
  user: User;
  voteType: VoteType;
}) => {
  await appDataSource.transaction(async (manager) => {
    await manager.findOne(Dream, {
      where: { id: dream.id },
      select: { id: true },
      lock: { mode: "pessimistic_write" },
    });

    const previousVote = await manager.findOne(Vote, {
      where: { dream: { id: dream.id }, user: { id: user.id } },
    });
    const vote = previousVote ?? manager.create(Vote, { dream, user });
    const previousType = previousVote?.vote;

    vote.vote = voteType;
    await manager.save(vote);

    const countChange = (type: VoteType): number =>
      Number(voteType === type) - Number(previousType === type);

    await manager
      .createQueryBuilder()
      .update(Dream)
      .whereInIds([dream.id])
      .set({
        upvotes: () => "GREATEST(upvotes + :upvoteChange, 0)",
        downvotes: () => "GREATEST(downvotes + :downvoteChange, 0)",
      })
      .setParameters({
        upvoteChange: countChange(VoteType.UPVOTE),
        downvoteChange: countChange(VoteType.DOWNVOTE),
      })
      .execute();
  });
};

/**
 * handle downvote dream
 * @param dream - dream should include contain user data
 */
export const handleDownvoteDream = async ({
  dream,
  user,
}: {
  dream: Dream;
  user: User;
}) => {
  let shouldIncreaseDownvotes = true,
    shouldDecreaseUpvotes = false;

  let [vote] = await voteRepository.find({
    where: { dream: { id: dream.id }, user: { id: user?.id } },
  });

  if (vote) {
    shouldIncreaseDownvotes = vote.vote === VoteType.DOWNVOTE ? false : true;
    shouldDecreaseUpvotes = vote.vote === VoteType.UPVOTE ? true : false;
  } else {
    vote = new Vote();
    vote.dream = dream;
    vote.user = user!;
  }

  vote.vote = VoteType.DOWNVOTE;
  // save vote
  await voteRepository.save(vote);

  // increment downvotes
  if (shouldIncreaseDownvotes) {
    await dreamRepository
      .createQueryBuilder()
      .update(Dream)
      .whereInIds([dream.id])
      .set({ downvotes: () => `${VOTE_FIELDS.DOWNVOTES} + 1` })
      .execute();
  }

  // decrement upvotes if needed
  if (shouldDecreaseUpvotes) {
    await dreamRepository
      .createQueryBuilder()
      .update(Dream)
      .whereInIds([dream.id])
      .set({ upvotes: () => `${VOTE_FIELDS.UPVOTES} - 1` })
      .execute();
  }
};

/**
 * get top dreams
 * @param {number} take - dreams to take
 * @returns {string[]} dreams uuids
 */
export const getTopDreams = async (take: number = 50) => {
  const dreams = await dreamRepository
    .createQueryBuilder()
    .where("Dream.deleted_at IS NULL")
    .andWhere("Dream.status = :status", { status: DreamStatusType.PROCESSED })
    .andWhere(
      "(Dream.mediaType IS NULL OR Dream.mediaType != :imageMediaType)",
      {
        imageMediaType: DreamMediaType.IMAGE,
      },
    )
    .orderBy("Dream.upvotes", "DESC")
    .addOrderBy("RANDOM()")
    .take(take)
    .getMany();

  return dreams.map((dream: Dream) => dream.uuid);
};

/**
 * get voted dreams
 * @param {string} uuid - user uuid
 * @returns {Dream[]} dreams
 */
export const getVotedDreams = async (
  uuid: string,
  viewer: User,
  options: {
    voteType?: VoteType;
    take: number;
    skip: number;
    search?: string;
  },
) => {
  const voteType = options.voteType;
  const search = options.search;
  const searchILike = search ? ILike(`%${search}%`) : undefined;

  const baseWhere = {
    user: { uuid },
    ...(voteType && { vote: voteType }),
  };

  const dreamWhere = whereVisible<Dream>(
    viewer,
    searchILike
      ? [
        { name: searchILike },
        { user: { name: searchILike } },
        { displayedOwner: { name: searchILike } },
      ]
      : {},
  );
  const where = dreamWhere.map((dream) => ({ ...baseWhere, dream }));

  const [votes, count] = await findAndCountRecords(voteRepository, {
    where,
    relations: {
      dream: {
        user: true,
        displayedOwner: true,
      },
    },
    select: {
      dream: getDreamSelectedColumns(),
    },
    take: options.take,
    skip: options.skip,
  });

  const dreams = votes.map((vote: Vote) => vote.dream);

  return {
    dreams,
    count,
  };
};
