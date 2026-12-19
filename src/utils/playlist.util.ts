import {
  Dream,
  Playlist,
  PlaylistItem,
  PlaylistKeyframe,
  User,
} from "entities";
import {
  EntityManager,
  FindOptionsSelect,
  FindOptionsRelations,
  FindOptionsWhere,
  In,
  ILike,
} from "typeorm";
import { getUserSelectedColumns } from "./user.util";
import { andWhereVisible, isContentOwner } from "./visibility.util";
import appDataSource from "database/app-data-source";
import { DreamMediaType, DreamStatusType } from "types/dream.types";
import { PlaylistItemType } from "types/playlist.types";
import { playlistKeyframeRepository } from "database/repositories";
import { findAndCountRecords } from "utils/find-and-count.util";

export interface GetPlaylistFilterOptions {
  // userId from the user that is requesting the playlist
  // needed to handle hidden field on playlist and nested items
  userId: number;
  isAdmin?: boolean;
  nsfw?: boolean;
  onlyProcessedDreams?: boolean;
}

interface PlaylistThumbnailFilterOptions extends GetPlaylistFilterOptions {
  rootPlaylistNsfw: boolean;
}

export type PlaylistThumbnailCandidate = Pick<PlaylistItem, "id"> & {
  playlist: Pick<Playlist, "id">;
  dreamItem: Pick<Dream, "id" | "thumbnail"> | null;
  playlistItem: Pick<Playlist, "id" | "thumbnail"> | null;
};

const playlistRepository = appDataSource.getRepository(Playlist);
const playlistItemRepository = appDataSource.getRepository(PlaylistItem);
const dreamRepository = appDataSource.getRepository(Dream);

export const getPlaylistFindOptionsWhere = (
  userId: number,
  isAdmin: boolean,
): FindOptionsWhere<Playlist> | FindOptionsWhere<Playlist>[] => {
  // For admins, no filtering is needed
  if (isAdmin) {
    return {};
  }

  return [
    { hidden: false },
    {
      hidden: true,
      user: { id: userId },
    },
  ];
};

export const getPlaylistSelectedColumns = ({
  featureRank,
}: {
  featureRank?: boolean;
  status?: boolean;
} = {}): FindOptionsSelect<Playlist> => {
  return {
    id: true,
    userId: true,
    uuid: true,
    name: true,
    description: true,
    thumbnail: true,
    prompt: true,
    // items: getPlaylistItemSelectedColumns(),
    created_at: true,
    updated_at: true,
    deleted_at: true,
    nsfw: true,
    hidden: true,
    loops: true,
    transitionTime: true,
    featureRank,
    user: getUserSelectedColumns(),
    displayedOwner: getUserSelectedColumns(),
  };
};

/**
 * The item queries load every dream column and do not filter the items of a
 * nested playlist. This removes the original video of dreams the viewer does
 * not own, and applies the hidden and nsfw rules of the item queries to the
 * nested items.
 */
export const hidePrivateItemContent = (
  items: PlaylistItem[],
  viewer: Pick<GetPlaylistFilterOptions, "userId" | "isAdmin" | "nsfw">,
): PlaylistItem[] => {
  const isOwn = (content: Dream | Playlist) =>
    isContentOwner({ id: viewer.userId }, content);
  const isVisible = (content?: Dream | Playlist | null) =>
    !content ||
    ((viewer.nsfw !== false || !content.nsfw) &&
      (viewer.isAdmin || !content.hidden || isOwn(content)));

  const visit = (item: PlaylistItem) => {
    const dream = item.dreamItem;
    if (dream && !viewer.isAdmin && !isOwn(dream)) {
      delete dream.original_video;
    }

    const nested = item.playlistItem;
    if (nested?.items) {
      nested.items = nested.items.filter(
        (child) => isVisible(child.dreamItem) && isVisible(child.playlistItem),
      );
      nested.items.forEach(visit);
    }
  };

  items.forEach(visit);

  return items;
};

export const getPlaylistFindOptionsRelations =
  (): FindOptionsRelations<Playlist> => {
    return {
      user: true,
      displayedOwner: true,
    };
  };

export const getPlaylistItemSelectedColumns =
  (): FindOptionsSelect<PlaylistItem> => {
    return {
      id: true,
      order: true,
      type: true,
      dreamItem: {
        id: true,
        uuid: true,
        name: true,
        thumbnail: true,
        nsfw: true,
        user: getUserSelectedColumns(),
        displayedOwner: getUserSelectedColumns(),
        updated_at: true,
        status: true,
        video: true,
        startKeyframe: {
          uuid: true,
        },
        endKeyframe: {
          uuid: true,
        },
      },
      playlistItem: {
        id: true,
        uuid: true,
        name: true,
        description: true,
        thumbnail: true,
        nsfw: true,
        user: getUserSelectedColumns(),
        displayedOwner: getUserSelectedColumns(),
        updated_at: true,
      },
      created_at: true,
      updated_at: true,
    };
  };

export const findOnePlaylist = async ({
  where,
  select,
  filter,
}: {
  where: FindOptionsWhere<Playlist> | FindOptionsWhere<Playlist>[];
  select: FindOptionsSelect<Playlist>;
  filter: GetPlaylistFilterOptions;
}): Promise<Playlist | null> => {
  const playlist = await playlistRepository.findOne({
    where: where,
    select: select,
    relations: getPlaylistFindOptionsRelations(),
  });

  if (!playlist) return null;

  // Get playlist items using query builder
  playlist.items = hidePrivateItemContent(
    await getPlaylistItemsQueryBuilder(playlist.id, filter),
    filter,
  );
  return playlist;
};

/**
 * findOnePlaylist without fetching items
 */
export const findOnePlaylistWithoutItems = async ({
  where,
  select,
}: {
  where: FindOptionsWhere<Playlist> | FindOptionsWhere<Playlist>[];
  select: FindOptionsSelect<Playlist>;
}): Promise<Playlist | null> => {
  const playlist = await playlistRepository.findOne({
    where: where,
    select: select,
    relations: getPlaylistFindOptionsRelations(),
  });

  if (!playlist) return null;

  return playlist;
};

export const sortNestedPlaylistItems = (items: PlaylistItem[]): void => {
  for (const item of items) {
    item.playlistItem?.items?.sort((a, b) => a.order - b.order);
  }
};

/**
 * Creates an optimized query builder for playlist items with all necessary relations
 */
export const getPlaylistItemsQueryBuilder = (
  playlistId: number,
  filter: GetPlaylistFilterOptions,
) => {
  const isAdmin = filter.isAdmin;
  const userId = filter.userId;

  // Define the user fields to select (excluding email)
  const createUserFieldSelections = (alias: string) => {
    return [
      `${alias}.id`,
      `${alias}.uuid`,
      `${alias}.name`,
      `${alias}.avatar`,
      // Add more if needed
    ];
  };

  const queryBuilder = playlistItemRepository
    .createQueryBuilder("item")
    .where("item.playlistId = :playlistId", { playlistId })
    // Ensure playlist items aren't deleted
    .andWhere("item.deleted_at IS NULL")
    // Dream item and its relations
    .leftJoinAndSelect("item.dreamItem", "dreamItem")
    .leftJoin("dreamItem.user", "dreamItemUser")
    .addSelect(createUserFieldSelections("dreamItemUser"))
    .leftJoin("dreamItem.displayedOwner", "dreamItemDisplayedOwner")
    .addSelect(createUserFieldSelections("dreamItemDisplayedOwner"))
    .leftJoinAndSelect("dreamItem.startKeyframe", "startKeyframe")
    .leftJoinAndSelect("dreamItem.endKeyframe", "endKeyframe")
    // Playlist item and its relations
    .leftJoinAndSelect("item.playlistItem", "playlistItem")
    .leftJoin("playlistItem.user", "playlistItemUser")
    .addSelect(createUserFieldSelections("playlistItemUser"))
    .leftJoin("playlistItem.displayedOwner", "playlistItemDisplayedOwner")
    .addSelect(createUserFieldSelections("playlistItemDisplayedOwner"))
    // Nested items within playlist items
    .leftJoinAndSelect("playlistItem.items", "nestedItems")
    .leftJoinAndSelect("nestedItems.dreamItem", "nestedDreamItem")
    .leftJoinAndSelect("nestedDreamItem.startKeyframe", "nestedStartKeyframe")
    .leftJoinAndSelect("nestedDreamItem.endKeyframe", "nestedEndKeyframe")
    .leftJoinAndSelect("nestedItems.playlistItem", "nestedPlaylistItem")
    // Order by item order
    .orderBy("item.order", "ASC")
    .addOrderBy("nestedItems.order", "ASC");

  // Apply filtering for nsfw
  if (filter?.nsfw === false) {
    queryBuilder.andWhere(
      `(
      (dreamItem.nsfw IS NULL OR dreamItem.nsfw = :nsfw) AND 
      (playlistItem.nsfw IS NULL OR playlistItem.nsfw = :nsfw)
    )`,
      { nsfw: false },
    );
  }

  // Apply filtering for get processed dreams only
  // For client endpoints, exclude image dreams
  if (filter?.onlyProcessedDreams) {
    queryBuilder.andWhere(
      `(
      (dreamItem.status = :status AND (dreamItem.mediaType IS NULL OR dreamItem.mediaType != :imageMediaType)) OR 
      playlistItem.id IS NOT NULL
    )`,
      {
        status: DreamStatusType.PROCESSED,
        imageMediaType: DreamMediaType.IMAGE,
      },
    );
  }

  if (!isAdmin) {
    // If the user is not an admin, only show non-hidden items if is not the owner
    queryBuilder.andWhere(
      `(
        (dreamItem.hidden IS NULL OR (dreamItem.hidden = false OR (dreamItem.hidden = true AND dreamItem.user.id = :userId))) AND
        (playlistItem.hidden IS NULL OR (playlistItem.hidden = false OR (playlistItem.hidden = true AND playlistItem.user.id = :userId)))
      )`,
      { userId },
    );
  }

  return queryBuilder.getMany();
};

export const computePlaylistThumbnailRecursive = async (
  playlistId: number,
  filter: PlaylistThumbnailFilterOptions,
  visited: Set<number> = new Set(),
): Promise<string | null> => {
  if (visited.has(playlistId)) {
    return null;
  }
  visited.add(playlistId);

  const { rootPlaylistNsfw, ...visibilityFilter } = filter;
  const thumbnailFilter: GetPlaylistFilterOptions = {
    ...visibilityFilter,
    nsfw: rootPlaylistNsfw && filter.nsfw === true,
  };
  const items = await getVisiblePlaylistItemsForThumbnail(
    playlistId,
    thumbnailFilter,
  );

  for (const item of items) {
    if (item.dreamItem?.thumbnail) {
      return item.dreamItem.thumbnail;
    }

    if (!item.playlistItem) {
      continue;
    }

    if (item.playlistItem.thumbnail) {
      return item.playlistItem.thumbnail;
    }

    const nestedThumbnail = await computePlaylistThumbnailRecursive(
      item.playlistItem.id,
      filter,
      visited,
    );

    if (nestedThumbnail) {
      return nestedThumbnail;
    }
  }

  return null;
};

export const computePlaylistThumbnailsBatch = async (
  playlists: ReadonlyArray<Pick<Playlist, "id" | "nsfw">>,
  filter: GetPlaylistFilterOptions,
): Promise<Map<number, string>> => {
  const resolved = new Map<number, string>();
  if (playlists.length === 0) return resolved;

  const byNsfwRule = new Map<boolean, number[]>();
  for (const playlist of playlists) {
    const nsfw = playlist.nsfw && filter.nsfw === true;
    const ids = byNsfwRule.get(nsfw);
    if (ids) ids.push(playlist.id);
    else byNsfwRule.set(nsfw, [playlist.id]);
  }

  const itemsByPlaylist = new Map<number, PlaylistThumbnailCandidate[]>();
  for (const [nsfw, ids] of byNsfwRule) {
    const items = await getVisiblePlaylistItemsForThumbnail(ids, {
      ...filter,
      nsfw,
    });

    for (const item of items) {
      const bucket = itemsByPlaylist.get(item.playlist.id);
      if (bucket) bucket.push(item);
      else itemsByPlaylist.set(item.playlist.id, [item]);
    }
  }

  for (const playlist of playlists) {
    for (const item of itemsByPlaylist.get(playlist.id) ?? []) {
      if (item.dreamItem?.thumbnail) {
        resolved.set(playlist.id, item.dreamItem.thumbnail);
        break;
      }

      if (!item.playlistItem) continue;

      if (item.playlistItem.thumbnail) {
        resolved.set(playlist.id, item.playlistItem.thumbnail);
        break;
      }

      const nested = await computePlaylistThumbnailRecursive(
        item.playlistItem.id,
        { ...filter, rootPlaylistNsfw: playlist.nsfw },
      );

      if (nested) {
        resolved.set(playlist.id, nested);
        break;
      }
    }
  }

  return resolved;
};

/**
 * Gets ordered playlist items that can provide a thumbnail under the same
 * visibility rules as playlist contents.
 */
export const getVisiblePlaylistItemsForThumbnail = async (
  playlistId: number | number[],
  filter: GetPlaylistFilterOptions,
): Promise<PlaylistThumbnailCandidate[]> => {
  if (Array.isArray(playlistId) && playlistId.length === 0) return [];
  const isAdmin = filter.isAdmin;
  const userId = filter.userId;

  const queryBuilder = playlistItemRepository
    .createQueryBuilder("item")
    .select("item.id")
    .innerJoin("item.playlist", "parent")
    .addSelect("parent.id")
    .where("item.playlistId IN (:...playlistIds)", {
      playlistIds: Array.isArray(playlistId) ? playlistId : [playlistId],
    })
    .andWhere("item.deleted_at IS NULL")
    .leftJoin("item.dreamItem", "dreamItem")
    .addSelect(["dreamItem.id", "dreamItem.thumbnail"])
    .leftJoin("item.playlistItem", "playlistItem")
    .addSelect(["playlistItem.id", "playlistItem.thumbnail"])
    .andWhere(
      "(dreamItem.thumbnail IS NOT NULL OR playlistItem.id IS NOT NULL)",
    )
    .orderBy("item.order", "ASC")
    .addOrderBy("item.id", "ASC");

  if (filter?.nsfw === false) {
    queryBuilder
      .andWhere("(dreamItem.nsfw = false OR dreamItem.nsfw IS NULL)")
      .andWhere("(playlistItem.nsfw = false OR playlistItem.nsfw IS NULL)");
  }

  if (!isAdmin) {
    queryBuilder
      .andWhere(
        "(dreamItem.hidden = false OR dreamItem.hidden IS NULL OR dreamItem.userId = :userId)",
        { userId },
      )
      .andWhere(
        "(playlistItem.hidden = false OR playlistItem.hidden IS NULL OR playlistItem.userId = :userId)",
        { userId },
      );
  }

  if (filter.onlyProcessedDreams) {
    queryBuilder.andWhere(
      `(
        (dreamItem.status = :status AND
          (dreamItem.mediaType IS NULL OR dreamItem.mediaType != :imageMediaType)) OR
        playlistItem.id IS NOT NULL
      )`,
      {
        status: DreamStatusType.PROCESSED,
        imageMediaType: DreamMediaType.IMAGE,
      },
    );
  }

  return await queryBuilder.getMany();
};

/**
 * Gets paginated playlist items
 */
export const getPaginatedPlaylistItems = async ({
  playlistId,
  filter,
  take = 30,
  skip = 0,
  search,
  order = "asc",
}: {
  playlistId: number;
  filter: GetPlaylistFilterOptions;
  take?: number;
  skip?: number;
  search?: string;
  order?: "asc" | "desc";
}) => {
  const isAdmin = filter.isAdmin;
  const userId = filter.userId;

  const createUserFieldSelections = (alias: string) => {
    return [`${alias}.id`, `${alias}.uuid`, `${alias}.name`, `${alias}.avatar`];
  };

  let queryBuilder = playlistItemRepository
    .createQueryBuilder("item")
    .where("item.playlistId = :playlistId", { playlistId })
    // Ensure playlist items aren't deleted
    .andWhere("item.deleted_at IS NULL")
    // Dream item and its relations
    .leftJoinAndSelect("item.dreamItem", "dreamItem")
    .leftJoin("dreamItem.user", "dreamItemUser")
    .addSelect(createUserFieldSelections("dreamItemUser"))
    .leftJoin("dreamItem.displayedOwner", "dreamItemDisplayedOwner")
    .addSelect(createUserFieldSelections("dreamItemDisplayedOwner"))
    .leftJoinAndSelect("dreamItem.startKeyframe", "startKeyframe")
    .leftJoinAndSelect("dreamItem.endKeyframe", "endKeyframe")
    // Playlist item and its relations
    .leftJoinAndSelect("item.playlistItem", "playlistItem")
    .leftJoin("playlistItem.user", "playlistItemUser")
    .addSelect(createUserFieldSelections("playlistItemUser"))
    .leftJoin("playlistItem.displayedOwner", "playlistItemDisplayedOwner")
    .addSelect(createUserFieldSelections("playlistItemDisplayedOwner"))
    // Nested items within playlist items
    .leftJoinAndSelect("playlistItem.items", "nestedItems")
    .leftJoinAndSelect("nestedItems.dreamItem", "nestedDreamItem")
    .leftJoinAndSelect("nestedDreamItem.startKeyframe", "nestedStartKeyframe")
    .leftJoinAndSelect("nestedDreamItem.endKeyframe", "nestedEndKeyframe")
    .leftJoinAndSelect("nestedItems.playlistItem", "nestedPlaylistItem");

  if (filter?.nsfw === false) {
    queryBuilder = queryBuilder
      .andWhere("(dreamItem.nsfw = false OR dreamItem.nsfw IS NULL)")
      .andWhere("(playlistItem.nsfw = false OR playlistItem.nsfw IS NULL)");
  }

  if (!isAdmin) {
    queryBuilder = queryBuilder
      .andWhere(
        "(dreamItem.hidden = false OR dreamItem.hidden IS NULL OR dreamItem.userId = :userId)",
        { userId },
      )
      .andWhere(
        "(playlistItem.hidden = false OR playlistItem.hidden IS NULL OR playlistItem.userId = :userId)",
        { userId },
      );
  }

  if (search) {
    queryBuilder.andWhere(
      "(dreamItem.name ILIKE :search OR playlistItem.name ILIKE :search)",
      { search: `%${search.replace(/[\\%_]/g, "\\$&")}%` },
    );
  }

  const direction = order === "desc" ? "DESC" : "ASC";
  queryBuilder = queryBuilder
    .orderBy("item.order", direction)
    .addOrderBy("item.id", direction);

  // Apply pagination
  queryBuilder = queryBuilder.skip(skip).take(take);

  const [items, totalCount] = await queryBuilder.getManyAndCount();

  sortNestedPlaylistItems(items);

  return {
    items: hidePrivateItemContent(items, filter),
    totalCount,
  };
};

/**
 * Gets paginated playlist keyframes
 */
export const getPaginatedPlaylistKeyframes = async ({
  playlistId,
  take = 30,
  skip = 0,
  search,
  order = "asc",
}: {
  playlistId: number;
  take?: number;
  skip?: number;
  search?: string;
  order?: "asc" | "desc";
}) => {
  const [keyframes, totalCount] = await findAndCountRecords(
    playlistKeyframeRepository,
    {
      where: {
        playlist: { id: playlistId },
        ...(search
          ? {
            keyframe: {
              name: ILike(`%${search.replace(/[\\%_]/g, "\\$&")}%`),
            },
          }
          : {}),
      },
      select: {
        id: true,
        order: true,
        updated_at: true,
        keyframe: {
          id: true,
          uuid: true,
          name: true,
          image: true,
          user: {
            id: true,
            uuid: true,
            name: true,
            avatar: true,
          },
          displayedOwner: {
            id: true,
            uuid: true,
            name: true,
            avatar: true,
          },
        },
      },
      relations: {
        keyframe: {
          user: true,
          displayedOwner: true,
        },
      },
      order: {
        order: order === "desc" ? "DESC" : "ASC",
        id: order === "desc" ? "DESC" : "ASC",
      },
      take,
      skip,
    },
  );

  return {
    keyframes,
    totalCount,
  };
};

export const getPlaylistPlaybackItems = async (
  playlistId: number,
  viewer: User,
): Promise<PlaylistItem[]> => {
  const query = playlistItemRepository
    .createQueryBuilder("item")
    .select([
      "item.id",
      "item.order",
      "dreamItem.id",
      "dreamItem.uuid",
      "dreamItem.video",
      "dreamItem.thumbnail",
      "dreamItem.name",
      "dreamItem.activityLevel",
      "startKeyframe.uuid",
      "endKeyframe.uuid",
    ])
    .leftJoin("item.dreamItem", "dreamItem")
    .leftJoin("dreamItem.startKeyframe", "startKeyframe")
    .leftJoin("dreamItem.endKeyframe", "endKeyframe")
    .where("item.playlistId = :playlistId", { playlistId })
    .andWhere("item.deleted_at IS NULL")
    .andWhere("item.type = :type", { type: PlaylistItemType.DREAM })
    .andWhere("dreamItem.status = :status", {
      status: DreamStatusType.PROCESSED,
    })
    .andWhere(
      "(dreamItem.mediaType IS NULL OR dreamItem.mediaType != :imageType)",
      { imageType: DreamMediaType.IMAGE },
    );

  const rows = await andWhereVisible(query, "dreamItem", viewer)
    .orderBy("item_order", "ASC")
    .getRawMany<{
      item_id: number;
      item_order: number;
      dreamItem_id: number;
      dreamItem_uuid: string;
      dreamItem_video: string;
      dreamItem_thumbnail: string;
      dreamItem_name: string;
      dreamItem_activityLevel: number;
      startKeyframe_uuid: string | null;
      endKeyframe_uuid: string | null;
    }>();

  return rows.map(
    (row) =>
      ({
        id: row.item_id,
        order: row.item_order,
        type: PlaylistItemType.DREAM,
        dreamItem: {
          id: row.dreamItem_id,
          uuid: row.dreamItem_uuid,
          video: row.dreamItem_video,
          thumbnail: row.dreamItem_thumbnail,
          name: row.dreamItem_name,
          activityLevel: row.dreamItem_activityLevel,
          startKeyframe: row.startKeyframe_uuid
            ? { uuid: row.startKeyframe_uuid }
            : null,
          endKeyframe: row.endKeyframe_uuid
            ? { uuid: row.endKeyframe_uuid }
            : null,
        },
      }) as unknown as PlaylistItem,
  );
};

export const refreshPlaylistUpdatedAtTimestamp = (id: number) =>
  playlistRepository.update(id, {});

export const refreshPlaylistUpdatedAtTimestampFromPlaylistItems = async (
  playlistItemsIds: number[],
) => {
  for (const id of playlistItemsIds) {
    const pi = await playlistItemRepository.findOne({
      where: { id },
      relations: {
        playlist: true,
      },
    });
    if (pi?.playlist) {
      await refreshPlaylistUpdatedAtTimestamp(pi.playlist.id);
    }
  }
};

/**
 * Deletes playlist item and resets playlist order
 */
export const deletePlaylistItemAndResetOrder = async ({
  playlistId,
  itemIdToDelete,
}: {
  playlistId: number;
  itemIdToDelete: number;
}) => {
  // Start a transaction and following steps
  await appDataSource.transaction(async (transactionalEntityManager) => {
    const itemToDelete = await transactionalEntityManager.findOne(
      PlaylistItem,
      {
        where: { id: itemIdToDelete, playlist: { id: playlistId } },
      },
    );

    // Handle not found
    if (!itemToDelete) {
      throw new Error("Playlist item not found");
    }

    const deletedOrder = itemToDelete.order;

    await transactionalEntityManager.softRemove(itemToDelete);

    await transactionalEntityManager
      .createQueryBuilder()
      .update(PlaylistItem)
      .set({
        order: () => `"order" - 1`,
      })
      .where("playlistId = :playlistId", { playlistId })
      .andWhere("deleted_at IS NULL")
      .andWhere(`"order" > :deletedOrder`, { deletedOrder })
      .execute();
  });
};

export const bulkDeletePlaylistItemsAndResetOrder = async ({
  playlistId,
  itemIdsToDelete,
  manager = appDataSource.manager,
}: {
  playlistId: number;
  itemIdsToDelete: number[];
  manager?: EntityManager;
}) => {
  if (itemIdsToDelete.length === 0) {
    return;
  }

  await manager.transaction(async (transactionalEntityManager) => {
    await transactionalEntityManager.softRemove(
      PlaylistItem,
      itemIdsToDelete.map((id) => ({ id, playlist: { id: playlistId } })),
    );

    const remainingItems = await transactionalEntityManager.find(PlaylistItem, {
      where: { playlist: { id: playlistId } },
      order: { order: "ASC" },
    });

    if (remainingItems.length > 0) {
      const caseStatements = remainingItems
        .map((item, index) => `WHEN id = ${item.id} THEN ${index}`)
        .join(" ");

      await transactionalEntityManager.query(
        `
        UPDATE playlist_item
        SET "order" = CASE ${caseStatements} END
        WHERE "playlistId" = $1 AND "deleted_at" IS NULL
      `,
        [playlistId],
      );
    }
  });
};

/**
 * Deletes playlist keyframe and resets playlist order
 */
export const deletePlaylistKeyframeAndResetOrder = async ({
  playlistId,
  playlistKeyframeId,
}: {
  playlistId: number;
  playlistKeyframeId: number;
}) => {
  // Start a transaction and following steps
  await appDataSource.transaction(async (transactionalEntityManager) => {
    const keyframeToDelete = await transactionalEntityManager.findOne(
      PlaylistKeyframe,
      {
        where: { id: playlistKeyframeId, playlist: { id: playlistId } },
      },
    );

    // Handle not found
    if (!keyframeToDelete) {
      throw new Error("Playlist keyframe not found");
    }

    const deletedOrder = keyframeToDelete.order;

    await transactionalEntityManager.softRemove(keyframeToDelete);

    await transactionalEntityManager
      .createQueryBuilder()
      .update(PlaylistKeyframe)
      .set({
        order: () => `"order" - 1`,
      })
      .where("playlistId = :playlistId", { playlistId })
      .andWhere("deleted_at IS NULL")
      .andWhere(`"order" > :deletedOrder`, { deletedOrder })
      .execute();
  });
};

/**
 *
 * @param uuids dreams uuids
 * @returns {Dream[]} array dreams
 */
export const populateDefautPlaylist = async (
  uuids?: string[],
): Promise<Dream[]> => {
  if (!uuids) {
    return [];
  }

  const dreams = await dreamRepository.find({
    where: { uuid: In(uuids) },
    relations: { user: true, startKeyframe: true, endKeyframe: true },
    select: {
      id: true,
      uuid: true,
      name: true,
      video: true,
      thumbnail: true,
      user: {
        id: true,
        uuid: true,
        name: true,
        avatar: true,
      },
    },
  });

  return dreams;
};
