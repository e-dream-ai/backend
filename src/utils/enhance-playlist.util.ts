import { canViewContent } from "./visibility.util";
import { getOwnerId } from "./ownership.util";
import {
  Dream,
  Keyframe,
  Playlist,
  PlaylistItem,
  PlaylistKeyframe,
  User,
} from "entities";
import { EntityManager, In } from "typeorm";
import appDataSource from "database/app-data-source";
import { dreamRepository, playlistItemRepository } from "database/repositories";
import { DreamStatusType } from "types/dream.types";
import { PlaylistItemType } from "types/playlist.types";
import { APP_LOGGER } from "shared/logger";
import { EnhancePlaylistPromptJson } from "./playlist-prompt.util";
import { mapAlgorithmToQueue, parsePromptJson } from "./prompt.util";
import {
  getSourceDreamUuid,
  IN_FLIGHT_STATUSES,
  planEnhanceKeyframes,
  planEnhanceRun,
  RunEnhancePlaylistResult,
  EnhanceRunSummary,
} from "./enhance-plan.util";
import {
  failDreamWithError,
  processDreamRequest,
  QUEUE_FAILURE_MESSAGE,
} from "./dream.util";
import {
  bulkDeletePlaylistItemsAndResetOrder,
  refreshPlaylistUpdatedAtTimestamp,
} from "./playlist.util";
import {
  cancelJobAcrossQueues,
  cancelJobsByDreamUuids,
} from "./job-cancel.util";

export type {
  RunEnhancePlaylistResult,
  EnhanceRunSummary,
} from "./enhance-plan.util";

const ENHANCE_SETTINGS_CHANGED = "Cancelled: enhance settings changed";

export class EnhanceSourceAccessError extends Error {
  constructor() {
    super("Source playlist is unavailable");
    this.name = "EnhanceSourceAccessError";
  }
}

type EnhancePlaylist = Pick<Playlist, "id" | "uuid" | "userId" | "user">;

const getManagedOwnerIds = (
  playlist: EnhancePlaylist,
  user: Pick<User, "id">,
): number[] => [...new Set([getOwnerId(playlist), user.id])];

const isOwnedBy = (
  ownerIds: readonly number[],
  dream: Dream | null | undefined,
): dream is Dream =>
  dream != null && dream.userId !== null && ownerIds.includes(dream.userId);

const getOrderedDreamItems = (
  manager: EntityManager,
  playlistId: number,
  ownerIds?: readonly number[],
): Promise<PlaylistItem[]> =>
  manager.find(PlaylistItem, {
    where: {
      playlist: { id: playlistId },
      type: PlaylistItemType.DREAM,
      ...(ownerIds && { dreamItem: { userId: In(ownerIds) } }),
    },
    relations: { dreamItem: { startKeyframe: true, endKeyframe: true } },
    order: { order: "ASC" },
  });

/**
 * Give the enhanced dreams the source playlist's keyframe structure (see
 * `planEnhanceKeyframes`). Keyframes from an earlier run are dropped from the
 * playlist first. An unmanaged dream keeps its own keyframes, except any that
 * point at those dropped keyframes. Returns how many dreams got a keyframe.
 */
const linkEnhancePlaylistKeyframes = async (
  manager: EntityManager,
  {
    playlistId,
    userId,
    ownerIds,
    sourceDreams,
  }: {
    playlistId: number;
    userId: number;
    ownerIds: readonly number[];
    sourceDreams: Dream[];
  },
): Promise<number> => {
  const dreams = (await getOrderedDreamItems(manager, playlistId, ownerIds))
    .map((item) => item.dreamItem)
    .filter((dream): dream is Dream => Boolean(dream));

  const existing = await manager.find(PlaylistKeyframe, {
    where: { playlist: { id: playlistId } },
    relations: { keyframe: true },
  });
  const staleKeyframeIds = new Set(
    existing.map((playlistKeyframe) => playlistKeyframe.keyframe?.id),
  );
  if (existing.length > 0) await manager.softRemove(existing);

  const plan = planEnhanceKeyframes(sourceDreams, dreams);

  const userRef = { id: userId } as User;
  const playlistRef = { id: playlistId } as Playlist;
  let keyframes: Keyframe[] = [];
  if (plan.keyframes.length > 0) {
    keyframes = await manager.save(
      plan.keyframes.map(({ name }) => {
        const keyframe = new Keyframe();
        keyframe.name = name;
        keyframe.user = userRef;
        return keyframe;
      }),
    );
    await manager.save(
      keyframes.map((keyframe, order) => {
        const playlistKeyframe = new PlaylistKeyframe();
        playlistKeyframe.playlist = playlistRef;
        playlistKeyframe.keyframe = keyframe;
        playlistKeyframe.order = order;
        return playlistKeyframe;
      }),
    );
  }

  const keyframeId = (index: number | null) =>
    index === null ? null : keyframes[index].id;
  const linkByDreamId = new Map(plan.links.map((link) => [link.dreamId, link]));
  const keepUnlessStale = (keyframe: Keyframe | null | undefined) =>
    keyframe && !staleKeyframeIds.has(keyframe.id) ? keyframe.id : null;

  const updates = dreams
    .map((dream) => {
      const link = linkByDreamId.get(dream.id);
      return {
        id: dream.id,
        startId: link
          ? keyframeId(link.start)
          : keepUnlessStale(dream.startKeyframe),
        endId: link ? keyframeId(link.end) : keepUnlessStale(dream.endKeyframe),
        changed:
          Boolean(link) ||
          (dream.startKeyframe?.id ?? null) !==
            keepUnlessStale(dream.startKeyframe) ||
          (dream.endKeyframe?.id ?? null) !==
            keepUnlessStale(dream.endKeyframe),
      };
    })
    .filter((update) => update.changed);

  for (let offset = 0; offset < updates.length; offset += 500) {
    const batch = updates.slice(offset, offset + 500);
    await manager.query(
      `UPDATE dream AS dream
         SET "startKeyframeId" = links.start_id, "endKeyframeId" = links.end_id, updated_at = NOW()
         FROM unnest($1::int[], $2::int[], $3::int[]) AS links(id, start_id, end_id)
         WHERE dream.id = links.id AND dream."userId" = ANY($4::int[]) AND dream.deleted_at IS NULL`,
      [
        batch.map((update) => update.id),
        batch.map((update) => update.startId),
        batch.map((update) => update.endId),
        ownerIds,
      ],
    );
  }

  return plan.links.filter((link) => link.start !== null || link.end !== null)
    .length;
};

type EnhanceRunArgs = {
  playlist: EnhancePlaylist;
  prompt: EnhancePlaylistPromptJson;
  user: User;
};

const CANDIDATE_BATCH = 500;

/**
 * The runner's processed dreams of these sources that sit in no playlist:
 * mostly enhanced dreams an earlier run swapped out. A dream still in another
 * playlist is left alone, since linking keyframes here would rewrite the
 * start/end keyframes that playlist relies on.
 *
 * Prompts are stored as JSON-encoded strings, so `prompt->>'…'` can't reach
 * inside them; a text match narrows the rows and the planner parses the rest.
 */
const findEnhanceCandidates = async (
  manager: EntityManager,
  userId: number,
  sourceUuids: string[],
): Promise<Dream[]> => {
  const candidates: Dream[] = [];
  for (let offset = 0; offset < sourceUuids.length; offset += CANDIDATE_BATCH) {
    const patterns = sourceUuids
      .slice(offset, offset + CANDIDATE_BATCH)
      .map((uuid) => `%${uuid}%`);
    candidates.push(
      ...(await manager
        .createQueryBuilder(Dream, "dream")
        .select(["dream.id", "dream.uuid", "dream.status", "dream.prompt"])
        .where("dream.userId = :userId", { userId })
        .andWhere("dream.status = :status", {
          status: DreamStatusType.PROCESSED,
        })
        .andWhere("dream.prompt::text LIKE '%source_dream_uuid%'")
        .andWhere("dream.prompt::text LIKE ANY(:patterns)", { patterns })
        .andWhere(
          `NOT EXISTS (SELECT 1 FROM playlist_item item
            WHERE item."dreamItemId" = dream.id AND item.deleted_at IS NULL)`,
        )
        .getMany()),
    );
  }
  return candidates;
};

const loadEnhanceRun = async (
  { playlist, prompt, user }: EnhanceRunArgs,
  manager: EntityManager = appDataSource.manager,
) => {
  const dreamAlgorithm = prompt.dream_algorithm ?? "enhance";
  const params = prompt.params ?? {};

  const source = await manager.findOne(Playlist, {
    where: { uuid: prompt.source_playlist_uuid },
    select: { id: true, uuid: true, userId: true, hidden: true, nsfw: true },
  });

  if (!source || !canViewContent(user, source)) {
    throw new EnhanceSourceAccessError();
  }

  const sourceItems = await getOrderedDreamItems(manager, source.id);
  const sourceDreams = sourceItems
    .map((item) => item.dreamItem)
    .filter((dream): dream is Dream => Boolean(dream));

  // Check every source before mutating the destination or queuing work.
  if (sourceDreams.some((dream) => !canViewContent(user, dream))) {
    throw new EnhanceSourceAccessError();
  }

  const derivedItems = await getOrderedDreamItems(
    manager,
    playlist.id,
    getManagedOwnerIds(playlist, user),
  );
  const candidates = await findEnhanceCandidates(
    manager,
    user.id,
    sourceDreams.map((dream) => dream.uuid),
  );

  const plan = planEnhanceRun({
    sourceDreams,
    derivedItems,
    candidates,
    dreamAlgorithm,
    params,
  });

  return { plan, sourceDreams, dreamAlgorithm, params };
};

/** What `runEnhancePlaylist` would do with this prompt. Writes nothing. */
export const previewEnhancePlaylist = async (
  args: EnhanceRunArgs,
): Promise<EnhanceRunSummary> => (await loadEnhanceRun(args)).plan.result;

const cancelReplacedJobs = async (dreams: Dream[]): Promise<void> => {
  const uuidsByQueue = new Map<string, string[]>();
  for (const dream of dreams) {
    const algorithm = parsePromptJson(dream)?.infinidream_algorithm;
    const queueName = algorithm ? mapAlgorithmToQueue(algorithm) : null;
    if (!queueName) continue;
    uuidsByQueue.set(queueName, [
      ...(uuidsByQueue.get(queueName) ?? []),
      dream.uuid,
    ]);
  }

  await Promise.all(
    [...uuidsByQueue].map(([queueName, uuids]) =>
      cancelJobsByDreamUuids(queueName, uuids).catch((error) =>
        APP_LOGGER.error(
          { err: error },
          `Failed to cancel replaced enhance jobs in queue ${queueName}`,
        ),
      ),
    ),
  );
};

const writeEnhanceRun = async (
  manager: EntityManager,
  args: EnhanceRunArgs,
) => {
  const { playlist, user } = args;

  await manager.query("SELECT pg_advisory_xact_lock(hashtext($1), $2)", [
    "enhance_run",
    user.id,
  ]);

  const { plan, sourceDreams, dreamAlgorithm, params } = await loadEnhanceRun(
    args,
    manager,
  );
  const { sourceOrder } = plan;

  if (plan.dreamsToCancel.length > 0) {
    await manager.update(
      Dream,
      {
        id: In(plan.dreamsToCancel.map((dream) => dream.id)),
        status: In(IN_FLIGHT_STATUSES),
      },
      { status: DreamStatusType.FAILED, error: ENHANCE_SETTINGS_CHANGED },
    );
  }

  await bulkDeletePlaylistItemsAndResetOrder({
    playlistId: playlist.id,
    itemIdsToDelete: plan.itemIdsToRemove,
    manager,
  });

  const userRef = { id: user.id } as User;

  for (const dream of plan.dreamsToRequeue) {
    dream.status = DreamStatusType.QUEUE;
    dream.error = null;
  }
  const requeuedDreams =
    plan.dreamsToRequeue.length > 0
      ? await manager.save(plan.dreamsToRequeue)
      : [];

  const newDreams = plan.sourcesToCreate.map(({ source }) => {
    const enhanceDream = new Dream();
    enhanceDream.name = `${source.name ?? "dream"} (enhance)`;
    enhanceDream.user = userRef;
    enhanceDream.status = DreamStatusType.QUEUE;
    enhanceDream.prompt = JSON.stringify({
      ...params,
      infinidream_algorithm: dreamAlgorithm,
      video_uuid: source.uuid,
      source_dream_uuid: source.uuid,
    });
    return enhanceDream;
  });
  const savedDreams = newDreams.length > 0 ? await manager.save(newDreams) : [];

  const itemsToAdd = [
    ...savedDreams.map((dream, index) => ({
      dream,
      order: plan.sourcesToCreate[index].order,
    })),
    ...plan.dreamsToReuse,
  ];
  if (itemsToAdd.length > 0) {
    await manager.save(
      itemsToAdd.map(({ dream, order }) => {
        const item = new PlaylistItem();
        item.playlist = { id: playlist.id } as Playlist;
        item.type = PlaylistItemType.DREAM;
        item.dreamItem = dream;
        item.order = order;
        return item;
      }),
    );
  }

  const ownerIds = getManagedOwnerIds(playlist, user);
  const finalItems = await getOrderedDreamItems(manager, playlist.id);
  const srcUuidByItemId = new Map<number, string | null>(
    finalItems.map((item) => [
      item.id,
      isOwnedBy(ownerIds, item.dreamItem)
        ? getSourceDreamUuid(item.dreamItem)
        : null,
    ]),
  );
  const orderedManaged = finalItems
    .filter((item) => srcUuidByItemId.get(item.id) !== null)
    .sort((a, b) => {
      const orderA = sourceOrder.get(srcUuidByItemId.get(a.id)!) ?? 0;
      const orderB = sourceOrder.get(srcUuidByItemId.get(b.id)!) ?? 0;
      return orderA - orderB;
    });
  const unmanaged = finalItems.filter(
    (item) => srcUuidByItemId.get(item.id) === null,
  );
  const ordered = [...orderedManaged, ...unmanaged];

  const changedOrders = ordered
    .map((item, order) => ({ id: item.id, previousOrder: item.order, order }))
    .filter((item) => item.previousOrder !== item.order);
  for (let offset = 0; offset < changedOrders.length; offset += 500) {
    const batch = changedOrders.slice(offset, offset + 500);
    await manager.query(
      `UPDATE playlist_item AS item SET "order" = positions.position, updated_at = NOW()
       FROM unnest($1::int[], $2::int[]) AS positions(id, position)
       WHERE item.id = positions.id AND item."playlistId" = $3 AND item.deleted_at IS NULL`,
      [
        batch.map((item) => item.id),
        batch.map((item) => item.order),
        playlist.id,
      ],
    );
  }

  const linked = await linkEnhancePlaylistKeyframes(manager, {
    playlistId: playlist.id,
    userId: user.id,
    ownerIds,
    sourceDreams,
  });

  return {
    result: { ...plan.result, linked },
    dreamsToCancel: plan.dreamsToCancel,
    dreamsToEnqueue: [...requeuedDreams, ...savedDreams],
  };
};

export const runEnhancePlaylist = async (
  args: EnhanceRunArgs,
): Promise<RunEnhancePlaylistResult> => {
  const { playlist } = args;
  const { result, dreamsToCancel, dreamsToEnqueue } =
    await appDataSource.transaction((manager) =>
      writeEnhanceRun(manager, args),
    );

  await cancelReplacedJobs(dreamsToCancel);

  for (const dream of dreamsToEnqueue) {
    try {
      const queued = await processDreamRequest(dream, DreamStatusType.NONE);
      if (queued?.status === "failed") {
        await failDreamWithError(dream, QUEUE_FAILURE_MESSAGE);
      }
    } catch (error) {
      APP_LOGGER.error(
        { err: error },
        `Failed to enqueue enhance job for dream ${dream.uuid} in playlist ${playlist.uuid}`,
      );
    }
  }

  await refreshPlaylistUpdatedAtTimestamp(playlist.id);

  APP_LOGGER.info(
    `Ran enhance playlist ${playlist.uuid}: ${JSON.stringify(result)}`,
  );

  return result;
};

export const cancelEnhancePlaylist = async ({
  playlist,
  user,
}: Pick<EnhanceRunArgs, "playlist" | "user">): Promise<{
  cancelled: number;
}> => {
  const items = await playlistItemRepository.find({
    where: {
      playlist: { id: playlist.id },
      type: PlaylistItemType.DREAM,
      dreamItem: { userId: In(getManagedOwnerIds(playlist, user)) },
    },
    relations: { dreamItem: true },
  });

  const outcomes = await Promise.all(
    items.map(async (item) => {
      const dream = item.dreamItem;
      if (!dream || getSourceDreamUuid(dream) === null) return false;
      try {
        const cancelResult = await cancelJobAcrossQueues(dream.uuid);
        if (!cancelResult.jobFound) return false;
        if (dream.status !== DreamStatusType.PROCESSED) {
          await dreamRepository.update(
            { uuid: dream.uuid },
            { status: DreamStatusType.FAILED, error: "Cancelled by user" },
          );
        }
        return true;
      } catch (error) {
        APP_LOGGER.error(
          { err: error },
          `Failed to cancel enhance job for dream ${dream.uuid}`,
        );
        return false;
      }
    }),
  );

  return { cancelled: outcomes.filter(Boolean).length };
};
