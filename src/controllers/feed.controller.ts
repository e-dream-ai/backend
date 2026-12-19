import { attachDreamProgress } from "services/job-progress.service";
import { attachPlaylistProgress } from "utils/playlist-summary.util";
import { PAGINATION } from "constants/pagination.constants";
import { feedItemRepository } from "database/repositories";
import { FeedItem } from "entities/FeedItem.entity";
import httpStatus from "http-status";
import { FindOptionsWhere } from "typeorm";
import { RequestType, ResponseType } from "types/express.types";
import { FeedItemType } from "types/feed-item.types";
import { GetFeedRequest, GetGroupedFeedRequest } from "types/feed.types";
import { DreamMediaType } from "types/dream.types";
import {
  formatFeedResponse,
  getFeedFindOptionsRelations,
  getFeedFindOptionsWhere,
  getFeedSelectedColumns,
  groupFeedDreamItemsByPlaylist,
} from "utils/feed.util";
import { handleInternalServerError, jsonResponse } from "utils/responses.util";
import { isAdmin } from "utils/user.util";
import { transformFeedItemsWithSignedUrls } from "utils/transform.util";
import { findAndCountRecords } from "utils/find-and-count.util";

/**
 * Handles get ranked feed
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - dreams gotten
 * BAD_REQUEST 400 - error getting dreams
 *
 */
export const handleGetRankedFeed = async (
  req: RequestType<unknown, GetFeedRequest>,
  res: ResponseType,
) => {
  const take = Math.min(
    Number(req.query.take) || PAGINATION.TAKE,
    PAGINATION.MAX_TAKE,
  );
  const skip = Number(req.query.skip) || PAGINATION.SKIP;
  const search = req.query.search ? String(req.query.search) : undefined;
  const user = res.locals.user!;
  const isUserAdmin = isAdmin(user);
  const nsfw = user?.nsfw;

  try {
    // Base query options
    const baseOptions: FindOptionsWhere<FeedItem> = {
      type: FeedItemType.PLAYLIST,
    };

    // Get where conditions with appropriate hidden item handling
    const whereSentence = getFeedFindOptionsWhere(baseOptions, {
      nsfw,
      search,
      isAdmin: isUserAdmin,
      userId: user.id,
      ranked: true,
    });

    const [rawFeed, count] = await findAndCountRecords(feedItemRepository, {
      where: whereSentence,
      select: getFeedSelectedColumns(),
      relations: getFeedFindOptionsRelations(),
      order: {
        playlistItem: {
          featureRank: "DESC",
        },
      },
      take,
      skip,
    });

    const feed = await formatFeedResponse(rawFeed, {
      userId: user.id,
      isAdmin: isUserAdmin,
      nsfw,
      onlyProcessedDreams: true,
    });

    // Transform feed items to include signed URLs
    const transformedFeed = await transformFeedItemsWithSignedUrls(feed);

    await attachPlaylistProgress(
      transformedFeed.map((item) => item.playlistItem),
      { userId: user.id, isAdmin: isUserAdmin, nsfw },
    );
    await attachDreamProgress(
      transformedFeed.flatMap((item) => item.dreamItem ?? []),
    );

    return res.status(httpStatus.OK).json(
      jsonResponse({
        success: true,
        data: { feed: transformedFeed, count },
      }),
    );
  } catch (err) {
    const error = err as Error;
    return handleInternalServerError(error, req as RequestType, res);
  }
};

/**
 * Handles get feed
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - dreams gotten
 * BAD_REQUEST 400 - error getting dreams
 *
 */
export const handleGetFeed = async (
  req: RequestType<unknown, GetFeedRequest>,
  res: ResponseType,
) => {
  const take = Math.min(
    Number(req.query.take) || PAGINATION.TAKE,
    PAGINATION.MAX_TAKE,
  );
  const skip = Number(req.query.skip) || PAGINATION.SKIP;
  const search = req.query.search ? String(req.query.search) : undefined;
  const userUUID = req.query.userUUID;
  const type = req.query.type;
  const mediaType =
    req.query.mediaType ||
    (type === FeedItemType.DREAM ? DreamMediaType.VIDEO : undefined);
  const user = res.locals.user!;
  const nsfw = user?.nsfw;
  // Convert to boolean since Joi handles it as string since we are working with a query param
  const onlyHidden = req.query.onlyHidden === "true";
  const isUserAdmin = isAdmin(user);

  try {
    // Base query options
    const baseOptions: FindOptionsWhere<FeedItem> = {
      ...(userUUID && { user: { uuid: userUUID } }),
      ...(type && { type }),
    };

    // Get where conditions with appropriate hidden item handling
    const whereSentence = getFeedFindOptionsWhere(baseOptions, {
      nsfw,
      search,
      onlyHidden,
      isAdmin: isUserAdmin,
      userId: user.id,
      mediaType,
    });

    const [rawFeed, count] = await findAndCountRecords(feedItemRepository, {
      where: whereSentence,
      select: getFeedSelectedColumns(),
      relations: getFeedFindOptionsRelations(),
      order: { created_at: "DESC" },
      take,
      skip,
    });

    const feed = await formatFeedResponse(rawFeed, {
      userId: user.id,
      isAdmin: isUserAdmin,
      nsfw,
      onlyProcessedDreams: true,
    });

    // Transform feed items to include signed URLs
    const transformedFeed = await transformFeedItemsWithSignedUrls(feed);

    await attachPlaylistProgress(
      transformedFeed.map((item) => item.playlistItem),
      { userId: user.id, isAdmin: isUserAdmin, nsfw },
    );
    await attachDreamProgress(
      transformedFeed.flatMap((item) => item.dreamItem ?? []),
    );

    return res.status(httpStatus.OK).json(
      jsonResponse({
        success: true,
        data: { feed: transformedFeed, count },
      }),
    );
  } catch (err) {
    const error = err as Error;
    return handleInternalServerError(error, req as RequestType, res);
  }
};

/**
 * Handles get my dreams
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - dreams gotten
 * BAD_REQUEST 400 - error getting dreams
 *
 */
export const handleGetMyDreams = async (
  req: RequestType,
  res: ResponseType,
) => {
  const take = Math.min(
    Number(req.query.take) || PAGINATION.TAKE,
    PAGINATION.MAX_TAKE,
  );
  const skip = Number(req.query.skip) || PAGINATION.SKIP;
  const user = res.locals.user!;
  const isUserAdmin = isAdmin(user);
  const nsfw = user?.nsfw;

  try {
    // Base query options
    const baseOptions: FindOptionsWhere<FeedItem> = {
      user: { id: user?.id },
    };

    // Get where conditions with appropriate hidden item handling
    const whereSentence = getFeedFindOptionsWhere(baseOptions, {
      nsfw,
      isAdmin: isUserAdmin,
      userId: user.id,
    });

    const [rawFeed, count] = await findAndCountRecords(feedItemRepository, {
      where: whereSentence,
      select: getFeedSelectedColumns(),
      relations: getFeedFindOptionsRelations(),
      order: { created_at: "DESC" },
      take,
      skip,
    });

    const feed = await formatFeedResponse(rawFeed, {
      userId: user.id,
      isAdmin: isUserAdmin,
      nsfw,
      onlyProcessedDreams: true,
    });

    // Transform feed items to include signed URLs
    const transformedFeed = await transformFeedItemsWithSignedUrls(feed);

    await attachPlaylistProgress(
      transformedFeed.map((item) => item.playlistItem),
      { userId: user.id, isAdmin: isUserAdmin, nsfw },
    );
    await attachDreamProgress(
      transformedFeed.flatMap((item) => item.dreamItem ?? []),
    );

    return res.status(httpStatus.OK).json(
      jsonResponse({
        success: true,
        data: { feed: transformedFeed, count },
      }),
    );
  } catch (err) {
    const error = err as Error;
    return handleInternalServerError(error, req, res);
  }
};

/**
 * Handles get grouped feed with virtual playlists
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - grouped feed gotten
 * BAD_REQUEST 400 - error getting grouped feed
 *
 */
export const handleGetGroupedFeed = async (
  req: RequestType<unknown, GetGroupedFeedRequest>,
  res: ResponseType,
) => {
  const take = Math.min(
    Number(req.query.take) || PAGINATION.TAKE,
    PAGINATION.MAX_TAKE,
  );
  const skip = Number(req.query.skip) || PAGINATION.SKIP;
  const search = req.query.search ? String(req.query.search) : undefined;
  const userUUID = req.query.userUUID;
  const type = req.query.type;
  const mediaType =
    req.query.mediaType ||
    (type === FeedItemType.DREAM ? DreamMediaType.VIDEO : undefined);
  const user = res.locals.user!;
  const nsfw = user?.nsfw;
  const onlyHidden = req.query.onlyHidden === "true";
  const orphans = req.query.orphans;
  const isUserAdmin = isAdmin(user);
  // Orphans are dreams so "only" leaves out playlists
  const feedItemType = orphans === "only" ? FeedItemType.DREAM : type;

  try {
    // Base query options
    const baseOptions: FindOptionsWhere<FeedItem> = {
      ...(userUUID && { user: { uuid: userUUID } }),
      ...(feedItemType && { type: feedItemType }),
    };

    // Get where conditions with appropriate hidden item handling
    const whereSentence = getFeedFindOptionsWhere(baseOptions, {
      nsfw,
      search,
      onlyHidden,
      isAdmin: isUserAdmin,
      userId: user.id,
      mediaType,
      orphans,
    });

    const [rawFeed, count] = await findAndCountRecords(feedItemRepository, {
      where: whereSentence,
      select: getFeedSelectedColumns(),
      relations: getFeedFindOptionsRelations(),
      order: { created_at: "DESC" },
      take,
      skip,
    });

    const feed = await formatFeedResponse(rawFeed, {
      userId: user.id,
      isAdmin: isUserAdmin,
      nsfw,
      onlyProcessedDreams: true,
    });

    // Transform feed items to include signed URLs
    const transformedFeed = await transformFeedItemsWithSignedUrls(feed);

    const groups = groupFeedDreamItemsByPlaylist(transformedFeed);

    const dreamUUIDs = new Set<string>();

    const virtualPlaylists = Array.from(groups.entries()).map(([, pl]) => pl);

    // Collect UUIDs of dreams that are now in virtual playlists
    groups.forEach((group) => {
      group.dreams.forEach((dream) => {
        dreamUUIDs.add(dream.uuid);
      });
    });

    // Filter out dreams that are now in virtual playlists from the main feed
    const filteredFeed = transformedFeed.filter(
      (feedItem) =>
        (feedItem.dreamItem || feedItem.playlistItem) &&
        !(feedItem.dreamItem && dreamUUIDs.has(feedItem.dreamItem.uuid)),
    );

    await attachPlaylistProgress(
      filteredFeed.map((item) => item.playlistItem),
      { userId: user.id, isAdmin: isUserAdmin, nsfw },
    );
    await attachDreamProgress([
      ...filteredFeed.flatMap((item) => item.dreamItem ?? []),
      ...virtualPlaylists.flatMap((playlist) => playlist.dreams ?? []),
    ]);

    return res.status(httpStatus.OK).json(
      jsonResponse({
        success: true,
        data: {
          feedItems: filteredFeed,
          virtualPlaylists,
          count,
        },
      }),
    );
  } catch (err) {
    const error = err as Error;
    return handleInternalServerError(error, req as RequestType, res);
  }
};
