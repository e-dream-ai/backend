import { addPlaylistItems } from "utils/playlist-items.util";
import {
  removeEditorProjectsForPlaylist,
  renameEditorProjectsForPlaylist,
} from "services/editor-project-playlist.service";
import { attachDreamProgress } from "services/job-progress.service";
import {
  attachPlaylistProgress,
  computePlaylistTotals,
  populatePlaylistThumbnails,
} from "utils/playlist-summary.util";
import { getOwnerId } from "utils/ownership.util";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { tracker } from "clients/google-analytics";
import { r2Client } from "clients/r2.client";

import { prepareImageUpload } from "utils/image.util";
import { requestImageNormalization } from "services/image-ingest.service";
import { GENERAL_MESSAGES } from "constants/messages/general.constants";
import { THUMBNAIL } from "constants/multimedia.constants";
import { PAGINATION } from "constants/pagination.constants";
import { PLAYLIST_PREFIX } from "constants/playlist.constants";
import { ROLES } from "constants/role.constants";
import appDataSource from "database/app-data-source";
import {
  defaultPlaylistRepository,
  playlistRepository,
  playlistKeyframeRepository,
  keyframeRepository,
  feedItemRepository,
  userRepository,
  playlistItemRepository,
} from "database/repositories";
import { FeedItem, Playlist, PlaylistKeyframe, User } from "entities";
import httpStatus from "http-status";
import env from "shared/env";
import { ILike } from "typeorm";
import { RequestType, ResponseType } from "types/express.types";
import { FeedItemType } from "types/feed-item.types";
import {
  AddPlaylistItemRequest,
  AddPlaylistItemsRequest,
  AddPlaylistKeyframeRequest,
  CreatePlaylistRequest,
  GetPlaylistQuery,
  GetPlaylistItemsQuery,
  GetPlaylistKeyframesQuery,
  OrderPlaylistRequest,
  PlaylistItemType,
  PlaylistParamsRequest,
  PreviewRunPlaylistRequest,
  RemovePlaylistItemRequest,
  RemovePlaylistKeyframeRequest,
  UpdatePlaylistRequest,
} from "types/playlist.types";
import { computeDefaultPlaylistFromUserId } from "utils/default-playlist.util";
import { canExecuteAction } from "utils/permissions.util";
import { parsePromptJson, serializePrompt } from "utils/prompt.util";
import {
  isEnhancePlaylistPrompt,
  EnhancePlaylistPromptJson,
} from "utils/playlist-prompt.util";
import {
  previewEnhancePlaylist,
  runEnhancePlaylist,
  EnhanceSourceAccessError,
  cancelEnhancePlaylist,
} from "utils/enhance-playlist.util";
import {
  deletePlaylistItemAndResetOrder,
  deletePlaylistKeyframeAndResetOrder,
  findOnePlaylist,
  findOnePlaylistWithoutItems,
  getPaginatedPlaylistItems,
  getPaginatedPlaylistKeyframes,
  getPlaylistFindOptionsRelations,
  getPlaylistFindOptionsWhere,
  getPlaylistSelectedColumns,
  populateDefautPlaylist,
  refreshPlaylistUpdatedAtTimestamp,
  computePlaylistThumbnailRecursive,
  getPlaylistPlaybackItems,
} from "utils/playlist.util";
import {
  handleNotFound,
  handleForbidden,
  jsonResponse,
  handleInternalServerError,
} from "utils/responses.util";
import { getUserIdentifier, isAdmin } from "utils/user.util";
import {
  transformPlaylistsWithSignedUrls,
  transformPlaylistWithSignedUrls,
  transformCurrentPlaylistWithSignedUrls,
  transformPlaylistItemsWithSignedUrls,
  transformPlaylistKeyframeEntitiesWithSignedUrls,
  transformDreamsWithSignedUrls,
} from "utils/transform.util";

/**
 * Handles get playlist
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - playlist
 * BAD_REQUEST 400 - error getting playlist
 *
 */
export const handleGetPlaylist = async (
  req: RequestType<unknown, unknown, PlaylistParamsRequest>,
  res: ResponseType,
) => {
  const uuid: string = req.params.uuid!;
  const user = res.locals.user!;
  const isUserAdmin = isAdmin(user);
  try {
    const playlist = await findOnePlaylistWithoutItems({
      where: { uuid },
      select: getPlaylistSelectedColumns({ featureRank: true }),
    });

    if (!playlist) {
      return handleNotFound(req as RequestType, res);
    }

    const isOwner = getOwnerId(playlist) === user.id;

    const isAllowed = canExecuteAction({
      isOwner,
      allowedRoles: [ROLES.ADMIN_GROUP],
      userRole: user?.role?.name,
    });

    // If is hidden and is not allowed to view return not found
    if (playlist.hidden && !isAllowed) {
      return handleNotFound(req as RequestType, res);
    }

    // Check NSFW content access
    if (playlist.nsfw && !user?.nsfw && !isOwner && !isUserAdmin) {
      return handleNotFound(req as RequestType, res);
    }

    /*
     * Check if the user is an admin
     * remove fields from the updateData object if is not an admin
     */
    if (!isAdmin(user)) {
      delete playlist.featureRank;
    }

    if (!playlist.thumbnail) {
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

    // Transform playlist to include signed URLs
    const transformedPlaylist = await transformPlaylistWithSignedUrls(playlist);

    const {
      totalDurationSeconds,
      totalFrames,
      totalDreamCount,
      media,
      progress,
    } = await computePlaylistTotals(playlist.id, {
      userId: user.id,
      isAdmin: isUserAdmin,
      nsfw: user?.nsfw,
    });

    return res.status(httpStatus.OK).json(
      jsonResponse({
        success: true,
        data: {
          playlist: {
            ...transformedPlaylist,
            totalDurationSeconds,
            totalFrames,
            totalDreamCount,
            media,
            progress,
          },
        },
      }),
    );
  } catch (err) {
    const error = err as Error;
    return handleInternalServerError(error, req as RequestType, res);
  }
};

/**
 * Handles get playlist references
 * Playlists Items where current playlist is included as child
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - playlists
 * BAD_REQUEST 400 - error getting playlists
 *
 */

/**
 * Handles get default playlist
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - playlist
 * BAD_REQUEST 400 - error getting playlist
 *
 */
export const handleGetDefaultPlaylist = async (
  req: RequestType,
  res: ResponseType,
) => {
  const user = res.locals.user!;

  try {
    let defaultPlaylist = await defaultPlaylistRepository.findOne({
      where: {
        user: {
          id: user!.id,
        },
      },
    });

    if (!defaultPlaylist) {
      defaultPlaylist = await computeDefaultPlaylistFromUserId(user?.id);
    }

    const dreams = await populateDefautPlaylist(defaultPlaylist.data);
    const transformedDreams = await transformDreamsWithSignedUrls(dreams);

    return res.status(httpStatus.OK).json(
      jsonResponse({
        success: true,
        data: { dreams: transformedDreams },
      }),
    );
  } catch (err) {
    const error = err as Error;
    return handleInternalServerError(error, req as RequestType, res);
  }
};

/**
 * Handles get playlist items with pagination
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - paginated playlist items
 * BAD_REQUEST 400 - error getting playlist items
 *
 */
export const handleGetPlaylistItems = async (
  req: RequestType<unknown, GetPlaylistItemsQuery, PlaylistParamsRequest>,
  res: ResponseType,
) => {
  const uuid: string = req.params.uuid!;
  const user = res.locals.user!;
  const isUserAdmin = isAdmin(user);

  const take = Math.min(Number(req.query.take) || PAGINATION.TAKE, 5000);
  const skip = Number(req.query.skip) || PAGINATION.SKIP;

  try {
    // First verify the playlist exists and user has access
    const playlist = await playlistRepository.findOne({
      where: { uuid },
      select: { id: true, userId: true, user: { id: true }, hidden: true },
      relations: { user: true },
    });

    if (!playlist) {
      return handleNotFound(req as RequestType, res);
    }

    const isOwner = getOwnerId(playlist) === user.id;
    const isAllowed = canExecuteAction({
      isOwner,
      allowedRoles: [ROLES.ADMIN_GROUP],
      userRole: user?.role?.name,
    });

    // If is hidden and is not allowed to view return not found
    if (playlist.hidden && !isAllowed) {
      return handleNotFound(req as RequestType, res);
    }

    // Get paginated items
    const result = await getPaginatedPlaylistItems({
      playlistId: playlist.id,
      filter: {
        userId: user.id,
        isAdmin: isUserAdmin,
        nsfw: user?.nsfw,
      },
      take,
      skip,
      search: req.query.search?.trim(),
      order: req.query.order,
    });

    for (const item of result.items) {
      if (item.playlistItem && !item.playlistItem.thumbnail) {
        const fallbackThumbnail = await computePlaylistThumbnailRecursive(
          item.playlistItem.id,
          {
            userId: user.id,
            isAdmin: isUserAdmin,
            nsfw: user?.nsfw,
            onlyProcessedDreams: true,
            rootPlaylistNsfw: item.playlistItem.nsfw,
          },
        );
        if (fallbackThumbnail) {
          item.playlistItem.thumbnail = fallbackThumbnail;
        }
      }
    }

    // Transform playlist items to include signed URLs
    const transformedItems = await transformPlaylistItemsWithSignedUrls(
      result.items,
    );

    const itemFilter = {
      userId: user.id,
      isAdmin: isUserAdmin,
      nsfw: user?.nsfw,
    };
    await attachPlaylistProgress(
      transformedItems.map((item) => item.playlistItem),
      itemFilter,
    );
    await attachDreamProgress(
      transformedItems.flatMap((item) => item.dreamItem ?? []),
    );

    return res.status(httpStatus.OK).json(
      jsonResponse({
        success: true,
        data: {
          items: transformedItems,
          totalCount: result.totalCount,
        },
      }),
    );
  } catch (err) {
    const error = err as Error;
    return handleInternalServerError(error, req as RequestType, res);
  }
};

export const handleGetPlaylistPlaybackItems = async (
  req: RequestType<unknown, unknown, PlaylistParamsRequest>,
  res: ResponseType,
) => {
  const uuid: string = req.params.uuid!;
  const user = res.locals.user!;

  try {
    const playlist = await playlistRepository.findOne({
      where: { uuid },
      select: { id: true, userId: true, user: { id: true }, hidden: true },
      relations: { user: true },
    });

    if (!playlist) {
      return handleNotFound(req as RequestType, res);
    }

    const isOwner = getOwnerId(playlist) === user.id;
    const isAllowed = canExecuteAction({
      isOwner,
      allowedRoles: [ROLES.ADMIN_GROUP],
      userRole: user?.role?.name,
    });

    if (playlist.hidden && !isAllowed) {
      return handleNotFound(req as RequestType, res);
    }

    const items = await transformPlaylistItemsWithSignedUrls(
      await getPlaylistPlaybackItems(playlist.id),
    );

    return res
      .status(httpStatus.OK)
      .json(jsonResponse({ success: true, data: { items } }));
  } catch (err) {
    const error = err as Error;
    return handleInternalServerError(error, req as RequestType, res);
  }
};

/**
 * Handles get playlist keyframes with pagination
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - paginated playlist keyframes
 * BAD_REQUEST 400 - error getting playlist keyframes
 *
 */
export const handleGetPlaylistKeyframes = async (
  req: RequestType<unknown, GetPlaylistKeyframesQuery, PlaylistParamsRequest>,
  res: ResponseType,
) => {
  const uuid: string = req.params.uuid!;
  const user = res.locals.user!;
  const isUserAdmin = isAdmin(user);

  const take = Math.min(Number(req.query.take) || PAGINATION.TAKE, 5000);
  const skip = Number(req.query.skip) || PAGINATION.SKIP;

  try {
    // First verify the playlist exists and user has access
    const playlist = await playlistRepository.findOne({
      where: { uuid },
      select: {
        id: true,
        userId: true,
        user: { id: true },
        hidden: true,
        nsfw: true,
      },
      relations: { user: true },
    });

    if (!playlist) {
      return handleNotFound(req as RequestType, res);
    }

    const isOwner = getOwnerId(playlist) === user.id;
    const isAllowed = canExecuteAction({
      isOwner,
      allowedRoles: [ROLES.ADMIN_GROUP],
      userRole: user?.role?.name,
    });

    // If is hidden and is not allowed to view return not found
    if (playlist.hidden && !isAllowed) {
      return handleNotFound(req as RequestType, res);
    }

    // Check NSFW content access
    if (playlist.nsfw && !user?.nsfw && !isOwner && !isUserAdmin) {
      return handleNotFound(req as RequestType, res);
    }

    // Get paginated keyframes
    const result = await getPaginatedPlaylistKeyframes({
      playlistId: playlist.id,
      take,
      skip,
      search: req.query.search?.trim(),
      order: req.query.order,
    });

    const transformedKeyframes =
      await transformPlaylistKeyframeEntitiesWithSignedUrls(result.keyframes);

    return res.status(httpStatus.OK).json(
      jsonResponse({
        success: true,
        data: {
          keyframes: transformedKeyframes,
          totalCount: result.totalCount,
        },
      }),
    );
  } catch (err) {
    const error = err as Error;
    return handleInternalServerError(error, req as RequestType, res);
  }
};

export const handleGetPlaylistReferences = async (
  req: RequestType<unknown, unknown, PlaylistParamsRequest>,
  res: ResponseType,
) => {
  const uuid: string = req.params.uuid!;
  const user = res.locals.user!;
  const isUserAdmin = isAdmin(user);

  try {
    const playlist = await findOnePlaylistWithoutItems({
      where: { uuid },
      select: getPlaylistSelectedColumns(),
    });

    if (!playlist) {
      return handleNotFound(req as RequestType, res);
    }

    const isOwner = getOwnerId(playlist) === user.id;
    const isAllowed = canExecuteAction({
      isOwner,
      allowedRoles: [ROLES.ADMIN_GROUP],
      userRole: user?.role?.name,
    });

    if (playlist.hidden && !isAllowed) {
      return handleNotFound(req as RequestType, res);
    }

    if (playlist.nsfw && !user?.nsfw && !isOwner && !isUserAdmin) {
      return handleNotFound(req as RequestType, res);
    }

    const where = getPlaylistFindOptionsWhere(user.id, isUserAdmin);
    const unfilteredReferences = await playlistItemRepository.find({
      where: Array.isArray(where)
        ? where.map((playlistWhere) => ({
          playlistItem: { uuid },
          type: PlaylistItemType.PLAYLIST,
          playlist: playlistWhere,
        }))
        : {
          playlistItem: { uuid },
          type: PlaylistItemType.PLAYLIST,
          playlist: where,
        },
      select: {
        id: true,
        type: true,
        order: true,
        created_at: true,
        updated_at: true,
        playlist: {
          ...getPlaylistSelectedColumns(),
        },
      },
      relations: {
        playlist: {
          user: true,
          displayedOwner: true,
        },
      },
    });

    const references = unfilteredReferences.filter((reference) => {
      const parentPlaylist = reference.playlist;
      if (!parentPlaylist) return false;
      const isParentOwner = getOwnerId(parentPlaylist) === user.id;

      if (
        parentPlaylist.nsfw &&
        !user?.nsfw &&
        !isParentOwner &&
        !isUserAdmin
      ) {
        return false;
      }

      return true;
    });

    for (const reference of references) {
      if (reference.playlist && !reference.playlist.thumbnail) {
        const fallbackThumbnail = await computePlaylistThumbnailRecursive(
          reference.playlist.id,
          {
            userId: user.id,
            isAdmin: isUserAdmin,
            nsfw: user?.nsfw,
            onlyProcessedDreams: true,
            rootPlaylistNsfw: reference.playlist.nsfw,
          },
        );
        if (fallbackThumbnail) {
          reference.playlist.thumbnail = fallbackThumbnail;
        }
      }
    }

    const transformedReferences =
      await transformPlaylistItemsWithSignedUrls(references);

    return res.status(httpStatus.OK).json(
      jsonResponse({
        success: true,
        data: {
          references: transformedReferences,
          count: transformedReferences.length,
        },
      }),
    );
  } catch (err) {
    const error = err as Error;
    return handleInternalServerError(error, req as RequestType, res);
  }
};

/**
 * Handles get playlist
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - playlist
 * BAD_REQUEST 400 - error getting playlist
 *
 */
export const handleGetPlaylists = async (
  req: RequestType<unknown, GetPlaylistQuery>,
  res: ResponseType,
) => {
  const take = Math.min(Number(req.query.take) || PAGINATION.TAKE, 5000);
  const skip = Number(req.query.skip) || PAGINATION.SKIP;
  const userUUID: string = req.query.userUUID!;

  const searchTerm = req.query?.search ? String(req.query.search) : undefined;
  const searchILike = searchTerm ? ILike(`%${searchTerm}%`) : undefined;

  const userCondition = { uuid: userUUID };
  const where = searchILike
    ? [
      { user: userCondition, name: searchILike },
      { user: userCondition, displayedOwner: { name: searchILike } },
    ]
    : { user: userCondition };

  try {
    const [playlists, count] = await playlistRepository.findAndCount({
      where,
      select: getPlaylistSelectedColumns(),
      order: { updated_at: "DESC", id: "DESC" },
      relations: {},
      take,
      skip,
    });

    const currentUser = res.locals.user;
    const isUserAdmin = isAdmin(currentUser);
    await populatePlaylistThumbnails(playlists, {
      userId: currentUser!.id,
      isAdmin: isUserAdmin,
      nsfw: currentUser?.nsfw,
    });

    // Transform playlists to include signed URLs
    const transformedPlaylists =
      await transformPlaylistsWithSignedUrls(playlists);

    await attachPlaylistProgress(transformedPlaylists, {
      userId: currentUser!.id,
      isAdmin: isUserAdmin,
      nsfw: currentUser?.nsfw,
    });

    return res.status(httpStatus.OK).json(
      jsonResponse({
        success: true,
        data: { playlists: transformedPlaylists, count },
      }),
    );
  } catch (err) {
    const error = err as Error;
    return handleInternalServerError(error, req as RequestType, res);
  }
};

/**
 * Handles create playlist
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - playlist
 * BAD_REQUEST 400 - error creating playlist
 *
 */
export const handleCreatePlaylist = async (
  req: RequestType<CreatePlaylistRequest>,
  res: ResponseType,
) => {
  const { name, description, nsfw, hidden, loops, transitionTime, prompt } =
    req.body;
  const user = res.locals.user!;

  try {
    // create playlist
    const playlist = new Playlist();
    playlist.name = name;
    playlist.description = description ?? "";
    playlist.nsfw = nsfw ?? false;
    playlist.hidden = hidden ?? false;
    playlist.loops = loops ?? 0;
    playlist.transitionTime = transitionTime ?? null;
    playlist.prompt = serializePrompt(prompt);
    playlist.user = user!;
    const createdPlaylist = await playlistRepository.save(playlist);

    /**
     * create feed item when playlist is created
     */
    const feedRepository = appDataSource.getRepository(FeedItem);

    const feedItem = new FeedItem();
    feedItem.type = FeedItemType.PLAYLIST;
    feedItem.user = createdPlaylist.user;
    feedItem.playlistItem = createdPlaylist;
    feedItem.created_at = createdPlaylist.created_at;
    feedItem.updated_at = createdPlaylist.updated_at;

    await feedRepository.save(feedItem);

    tracker.sendEventWithRequestContext(res, user.uuid, "PLAYLIST_CREATED", {
      playlist_uuid: playlist.uuid,
    });

    const savedPlaylist = await playlistRepository.findOneOrFail({
      where: { id: createdPlaylist.id },
      relations: getPlaylistFindOptionsRelations(),
      select: getPlaylistSelectedColumns(),
    });

    return res
      .status(httpStatus.CREATED)
      .json(jsonResponse({ success: true, data: { playlist: savedPlaylist } }));
  } catch (err) {
    const error = err as Error;
    return handleInternalServerError(error, req, res);
  }
};

/**
 * Handles update playlist
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - playlist
 * BAD_REQUEST 400 - error updating playlist
 *
 */
export const handleUpdatePlaylist = async (
  req: RequestType<UpdatePlaylistRequest, unknown, PlaylistParamsRequest>,
  res: ResponseType,
) => {
  const uuid: string = req.params.uuid!;
  const user = res.locals.user!;
  const isUserAdmin = isAdmin(user);

  try {
    const playlist = await findOnePlaylist({
      where: { uuid },
      select: getPlaylistSelectedColumns({ featureRank: true }),
      filter: {
        userId: user.id,
        isAdmin: isUserAdmin,
        nsfw: user?.nsfw,
      },
    });

    if (!playlist) {
      return handleNotFound(req as RequestType, res);
    }

    const isAllowed = canExecuteAction({
      isOwner: getOwnerId(playlist) === user.id,
      allowedRoles: [ROLES.ADMIN_GROUP],
      userRole: user?.role?.name,
    });

    if (!isAllowed) {
      return handleForbidden(req as RequestType, res);
    }

    /* eslint-disable @typescript-eslint/no-unused-vars */
    const {
      displayedOwner: _displayedOwner,
      user: _user,
      prompt: _prompt,
      ...sanitizedData
    } = req.body;
    /* eslint-enable @typescript-eslint/no-unused-vars */

    // Define an object to hold the fields that are allowed to be updated
    let updateData: Partial<Playlist> = sanitizedData as Omit<
      UpdatePlaylistRequest,
      "displayedOwner" | "user" | "prompt"
    >;

    if (req.body.prompt !== undefined) {
      updateData = {
        ...updateData,
        prompt: serializePrompt(req.body.prompt),
      };
    }

    let displayedOwner: User | null = null;
    if (isAdmin(user) && req.body.displayedOwner) {
      displayedOwner = await userRepository.findOneBy({
        id: req.body.displayedOwner,
      });
    }

    /**
     * update displayed owner for playlist and feed item
     */
    if (displayedOwner) {
      updateData = { ...updateData, displayedOwner: displayedOwner };
      /**
       * update feed item user too
       */
      await feedItemRepository.update(
        { playlistItem: { id: playlist.id } },
        { user: displayedOwner },
      );
    }

    if (isAdmin(user) && req.body.user) {
      const newOwner = await userRepository.findOne({
        where: { uuid: req.body.user },
      });

      if (!newOwner) {
        return handleNotFound(req as RequestType, res, {
          message: "User not found",
        });
      }

      updateData = { ...updateData, user: newOwner };
      await feedItemRepository.update(
        { playlistItem: { id: playlist.id } },
        { user: newOwner },
      );
    }

    if (!isAdmin(user)) {
      /*
       * Check if the user is an admin
       * remove fields from the updateData object if is not an admin
       */
      updateData = { ...updateData };
    }

    await playlistRepository.update(playlist.id, {
      ...updateData,
    });

    const nextName = updateData.name;
    if (nextName && nextName !== playlist.name) {
      await renameEditorProjectsForPlaylist(playlist.id, nextName);
    }

    const updatedPlaylist = await findOnePlaylist({
      where: { uuid },
      select: getPlaylistSelectedColumns({ featureRank: true }),
      filter: {
        userId: user.id,
        isAdmin: isUserAdmin,
        nsfw: user?.nsfw,
      },
    });

    if (!updatedPlaylist) {
      return handleNotFound(req as RequestType, res);
    }

    if (!isAdmin(user)) {
      delete updatedPlaylist.featureRank;
    }

    if (!updatedPlaylist.thumbnail) {
      const fallbackThumbnail = await computePlaylistThumbnailRecursive(
        updatedPlaylist.id,
        {
          userId: user.id,
          isAdmin: isUserAdmin,
          nsfw: user?.nsfw,
          onlyProcessedDreams: true,
          rootPlaylistNsfw: updatedPlaylist.nsfw,
        },
      );

      if (fallbackThumbnail) {
        updatedPlaylist.thumbnail = fallbackThumbnail;
      }
    }

    const transformedPlaylist =
      await transformCurrentPlaylistWithSignedUrls(updatedPlaylist);

    return res.status(httpStatus.OK).json(
      jsonResponse({
        success: true,
        data: { playlist: transformedPlaylist },
      }),
    );
  } catch (err) {
    const error = err as Error;
    return handleInternalServerError(error, req as RequestType, res);
  }
};

/**
 * Handles update thumbnail playlist
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - thumbnail playlist updated
 * BAD_REQUEST 400 - error updating playlist thumbnail
 *
 */
export const handleUpdateThumbnailPlaylist = async (
  req: RequestType<unknown, unknown, PlaylistParamsRequest>,
  res: ResponseType,
) => {
  const user = res.locals.user!;
  const uuid: string = req.params.uuid!;
  const isUserAdmin = isAdmin(user);

  try {
    const playlist = await findOnePlaylist({
      where: { uuid },
      select: getPlaylistSelectedColumns(),
      filter: {
        userId: user.id,
        isAdmin: isUserAdmin,
        nsfw: user?.nsfw,
      },
    });

    if (!playlist) {
      return handleNotFound(req as RequestType, res);
    }

    const isAllowed = canExecuteAction({
      isOwner: getOwnerId(playlist) === user.id,
      allowedRoles: [ROLES.ADMIN_GROUP],
      userRole: user?.role?.name,
    });

    if (!isAllowed) {
      return handleForbidden(req as RequestType, res);
    }

    // update playlist
    const upload = req.file
      ? prepareImageUpload(req.file, "thumbnail")
      : undefined;
    let newThumbnail: string | null = null;

    if (upload) {
      const playlistFolder = `${getUserIdentifier(user)}/${PLAYLIST_PREFIX}-${
        playlist.id
      }`;
      newThumbnail = `${playlistFolder}/${THUMBNAIL}-${Date.now()}.${
        upload.extension
      }`;
      await r2Client.send(
        new PutObjectCommand({
          Bucket: env.R2_BUCKET_NAME,
          Key: newThumbnail,
          Body: upload.buffer,
          ContentType: upload.contentType || "image/jpeg",
          CacheControl: "no-cache",
          Expires: new Date(),
        }),
      );
      if (upload.needsNormalization) {
        requestImageNormalization({
          object_key: newThumbnail,
          preset: "thumbnail",
          cache_control: "no-cache",
        });
      }
    }

    await playlistRepository.update(
      { id: playlist.id },
      { thumbnail: newThumbnail },
    );

    playlist.thumbnail = newThumbnail;

    const transformedPlaylist = await transformPlaylistWithSignedUrls(playlist);

    return res.status(httpStatus.OK).json(
      jsonResponse({
        success: true,
        data: { playlist: transformedPlaylist },
      }),
    );
  } catch (err) {
    const error = err as Error;
    return handleInternalServerError(error, req as RequestType, res);
  }
};

/**
 * Handles delete playlist
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - playlist
 * BAD_REQUEST 400 - error deleting playlist
 *
 */
export const handleDeletePlaylist = async (
  req: RequestType<unknown, unknown, PlaylistParamsRequest>,
  res: ResponseType,
) => {
  const uuid: string = req.params.uuid!;
  const user = res.locals.user!;
  try {
    const playlist = await playlistRepository.findOne({
      where: { uuid },
      select: { id: true, userId: true, user: { id: true } },
      relations: {
        user: true,
        feedItem: true,
        playlistItems: true,
      },
    });

    if (!playlist) {
      return handleNotFound(req as RequestType, res);
    }

    const isAllowed = canExecuteAction({
      isOwner: getOwnerId(playlist) === user.id,
      allowedRoles: [ROLES.ADMIN_GROUP],
      userRole: user?.role?.name,
    });

    if (!isAllowed) {
      return handleForbidden(req as RequestType, res);
    }

    const affected = await playlistRepository.softRemove(playlist);

    if (!affected) {
      return handleNotFound(req as RequestType, res);
    }

    await removeEditorProjectsForPlaylist(playlist.id);

    return res.status(httpStatus.OK).json(jsonResponse({ success: true }));
  } catch (err) {
    const error = err as Error;
    return handleInternalServerError(error, req as RequestType, res);
  }
};

/**
 * Handles create playlist
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - playlist
 * BAD_REQUEST 400 - error updating playlist
 *
 */

export const handleOrderPlaylist = async (
  req: RequestType<OrderPlaylistRequest, unknown, PlaylistParamsRequest>,
  res: ResponseType,
) => {
  const uuid: string = req.params.uuid!;
  const user = res.locals.user!;
  const order = req.body.order!;
  const isUserAdmin = isAdmin(user);

  try {
    const playlist = await playlistRepository.findOne({
      where: { uuid },
      // only need to query the user id
      select: { id: true, userId: true, user: { id: true } },
      relations: {
        user: true,
      },
    });

    if (!playlist) {
      return handleNotFound(req as RequestType, res);
    }

    const isAllowed = canExecuteAction({
      isOwner: getOwnerId(playlist) === user.id,
      allowedRoles: [ROLES.ADMIN_GROUP],
      userRole: user?.role?.name,
    });

    if (!isAllowed) {
      return handleForbidden(req as RequestType, res);
    }

    /**
     * update item order
     */
    for (const item of order) {
      await playlistItemRepository.update(
        {
          id: item.id,
          playlist: {
            id: playlist.id,
          },
        },
        { order: item.order },
      );
    }

    /**
     * playlist updated_at updated after ordering
     */
    await refreshPlaylistUpdatedAtTimestamp(playlist.id);

    const result = await getPaginatedPlaylistItems({
      playlistId: playlist.id,
      filter: {
        userId: user.id,
        isAdmin: isUserAdmin,
        nsfw: user?.nsfw,
      },
      take: PAGINATION.PLAYLIST_ITEMS_TAKE,
      skip: 0,
    });

    for (const item of result.items) {
      if (item.playlistItem && !item.playlistItem.thumbnail) {
        const fallbackThumbnail = await computePlaylistThumbnailRecursive(
          item.playlistItem.id,
          {
            userId: user.id,
            isAdmin: isUserAdmin,
            nsfw: user?.nsfw,
            onlyProcessedDreams: true,
            rootPlaylistNsfw: item.playlistItem.nsfw,
          },
        );
        if (fallbackThumbnail) {
          item.playlistItem.thumbnail = fallbackThumbnail;
        }
      }
    }

    const transformedItems = await transformPlaylistItemsWithSignedUrls(
      result.items,
    );

    return res.status(httpStatus.OK).json(
      jsonResponse({
        success: true,
        data: {
          items: transformedItems,
          totalCount: result.totalCount,
        },
      }),
    );
  } catch (err) {
    const error = err as Error;
    return handleInternalServerError(error, req as RequestType, res);
  }
};

/**
 * Handles add item to playlist
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - playlist
 * BAD_REQUEST 400 - error adding playlist item
 *
 */
const handleAddItems = async (
  req: RequestType<unknown, unknown, PlaylistParamsRequest>,
  res: ResponseType,
  items: AddPlaylistItemRequest[],
  single: boolean,
) => {
  const user = res.locals.user!;
  try {
    const result = await addPlaylistItems(req.params.uuid!, items, user);
    switch (result.status) {
      case "not-found":
        return handleNotFound(req as RequestType, res);
      case "forbidden":
        return handleForbidden(req as RequestType, res);
      case "conflict":
        return res.status(httpStatus.CONFLICT).json(
          jsonResponse({
            success: false,
            message: GENERAL_MESSAGES.DUPLICATED,
          }),
        );
      case "created": {
        tracker.sendEventWithRequestContext(
          res,
          user.uuid,
          "PLAYLIST_ITEM_ADDED",
          {
            playlist_uuid: result.playlist.uuid,
          },
        );
        return res.status(httpStatus.CREATED).json(
          jsonResponse({
            success: true,
            data: single
              ? { playlistItem: result.items[0] }
              : { added: result.items.length },
          }),
        );
      }
    }
  } catch (error) {
    return handleInternalServerError(error as Error, req as RequestType, res);
  }
};

export const handleAddPlaylistItem = (
  req: RequestType<AddPlaylistItemRequest, unknown, PlaylistParamsRequest>,
  res: ResponseType,
) =>
  handleAddItems(
    req,
    res,
    [{ type: req.body.type!, uuid: req.body.uuid! }],
    true,
  );

export const handleAddPlaylistItems = (
  req: RequestType<AddPlaylistItemsRequest, unknown, PlaylistParamsRequest>,
  res: ResponseType,
) =>
  handleAddItems(
    req,
    res,
    req.body.items!.map((item) => ({ type: item.type!, uuid: item.uuid! })),
    false,
  );

/**
 * Handles remove item from playlist
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - playlist
 * BAD_REQUEST 400 - error deleting playlist item
 *
 */
export const handleRemovePlaylistItem = async (
  req: RequestType<unknown, unknown, RemovePlaylistItemRequest>,
  res: ResponseType,
) => {
  const uuid: string = req.params.uuid!;
  const itemId: number = req.params.itemId!;
  const user = res.locals.user!;
  try {
    const playlist = await playlistRepository.findOne({
      where: { uuid },
      // only need to query the user id
      select: { id: true, userId: true, user: { id: true } },
      relations: {
        user: true,
      },
    });
    if (!playlist) {
      return handleNotFound(req as RequestType, res);
    }

    const isAllowed = canExecuteAction({
      isOwner: getOwnerId(playlist) === user.id,
      allowedRoles: [ROLES.ADMIN_GROUP],
      userRole: user?.role?.name,
    });

    if (!isAllowed) {
      return handleForbidden(req as RequestType, res);
    }

    const playlistItem = await playlistItemRepository.findOne({
      where: { id: itemId, playlist: { id: playlist.id } },
    });

    if (!playlistItem) {
      return handleNotFound(req as RequestType, res);
    }

    // Delete item and reset order
    await deletePlaylistItemAndResetOrder({
      playlistId: playlist.id,
      itemIdToDelete: playlistItem.id,
    });
    await refreshPlaylistUpdatedAtTimestamp(playlist.id);

    return res.status(httpStatus.OK).json(jsonResponse({ success: true }));
  } catch (err) {
    const error = err as Error;
    return handleInternalServerError(error, req as RequestType, res);
  }
};

/**
 * Handles add keyframe to playlist
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - playlist
 * BAD_REQUEST 400 - error adding playlist keyframe
 *
 */
export const handleAddPlaylistKeyframe = async (
  req: RequestType<AddPlaylistKeyframeRequest, unknown, PlaylistParamsRequest>,
  res: ResponseType,
) => {
  const uuid: string = req.params.uuid!;
  const keyframeUUID = req.body.uuid!;
  const user = res.locals.user!;

  try {
    const playlist = await playlistRepository.findOne({
      where: { uuid },
      // only need to query the user id
      select: { id: true, userId: true, user: { id: true } },
      relations: {
        user: true,
      },
    });

    if (!playlist) {
      return handleNotFound(req as RequestType, res);
    }

    const isAllowed = canExecuteAction({
      isOwner: getOwnerId(playlist) === user.id,
      allowedRoles: [ROLES.ADMIN_GROUP],
      userRole: user?.role?.name,
    });

    if (!isAllowed) {
      return handleForbidden(req as RequestType, res);
    }

    /**
     * Handle duplicated keyframe
     */
    let [playlistKeyframe] = await playlistKeyframeRepository.find({
      where: { playlist: { uuid }, keyframe: { uuid: keyframeUUID } },
    });

    if (playlistKeyframe) {
      return res.status(httpStatus.CONFLICT).json(
        jsonResponse({
          success: false,
          message: GENERAL_MESSAGES.DUPLICATED,
        }),
      );
    }

    /**
     * Creating playlist keyframe
     */
    playlistKeyframe = new PlaylistKeyframe();
    playlistKeyframe.playlist = playlist;

    /**
     * Set the order of the new keyframe based on the current number of keyframes in the playlist
     */
    const keyframeCount = await playlistKeyframeRepository.count({
      where: {
        playlist: { id: playlist.id },
      },
    });
    playlistKeyframe.order = keyframeCount || 0;

    const keyframeToAdd = await keyframeRepository.findOne({
      where: { uuid: keyframeUUID },
    });

    if (!keyframeToAdd) {
      return handleNotFound(req as RequestType, res);
    }

    playlistKeyframe.keyframe = keyframeToAdd;

    const createdPlaylistKeyframe =
      await playlistKeyframeRepository.save(playlistKeyframe);

    refreshPlaylistUpdatedAtTimestamp(playlist.id);

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { playlist: __, ...plKeyframe } = createdPlaylistKeyframe;

    return res.status(httpStatus.CREATED).json(
      jsonResponse({
        success: true,
        data: { playlistKeyframe: plKeyframe },
      }),
    );
  } catch (err) {
    const error = err as Error;
    return handleInternalServerError(error, req as RequestType, res);
  }
};

/**
 * Handles remove keyframe from playlist
 *
 * @param {RequestType} req - Request object
 * @param {Response} res - Response object
 *
 * @returns {Response} Returns response
 * OK 200 - playlist
 * BAD_REQUEST 400 - error deleting playlist keyframe
 *
 */
export const handleRemovePlaylistKeyframe = async (
  req: RequestType<unknown, unknown, RemovePlaylistKeyframeRequest>,
  res: ResponseType,
) => {
  const uuid: string = req.params.uuid!;
  const playlistKeyframeId: number = req.params.playlistKeyframeId!;
  const user = res.locals.user!;
  try {
    const playlist = await playlistRepository.findOne({
      where: { uuid },
      // only need to query the user id
      select: { id: true, userId: true, user: { id: true } },
      relations: {
        user: true,
      },
    });

    if (!playlist) {
      return handleNotFound(req as RequestType, res);
    }

    const isAllowed = canExecuteAction({
      isOwner: getOwnerId(playlist) === user.id,
      allowedRoles: [ROLES.ADMIN_GROUP],
      userRole: user?.role?.name,
    });

    if (!isAllowed) {
      return handleForbidden(req as RequestType, res);
    }

    const playlistKeyframe = await playlistKeyframeRepository.findOne({
      where: { id: playlistKeyframeId, playlist: { id: playlist.id } },
    });

    if (!playlistKeyframe) {
      return handleNotFound(req as RequestType, res);
    }

    // Delete keyframe and reset order
    await deletePlaylistKeyframeAndResetOrder({
      playlistId: playlist.id,
      playlistKeyframeId: playlistKeyframe.id,
    });
    await refreshPlaylistUpdatedAtTimestamp(playlist.id);

    return res.status(httpStatus.OK).json(jsonResponse({ success: true }));
  } catch (err) {
    const error = err as Error;
    return handleInternalServerError(error, req as RequestType, res);
  }
};

const loadPlaylistForOwnerAction = async (
  req: RequestType<unknown, unknown, PlaylistParamsRequest>,
  res: ResponseType,
): Promise<Playlist | null> => {
  const uuid: string = req.params.uuid!;
  const user = res.locals.user!;

  const playlist = await playlistRepository.findOne({
    where: { uuid },
    select: {
      id: true,
      uuid: true,
      prompt: true,
      userId: true,
      user: { id: true },
    },
    relations: { user: true },
  });

  if (!playlist) {
    handleNotFound(req as RequestType, res);
    return null;
  }

  const isAllowed = canExecuteAction({
    isOwner: getOwnerId(playlist) === user.id,
    allowedRoles: [ROLES.ADMIN_GROUP],
    userRole: user?.role?.name,
  });

  if (!isAllowed) {
    handleForbidden(req as RequestType, res);
    return null;
  }

  return playlist;
};

const loadEnhancePlaylistForRun = async (
  req: RequestType<unknown, unknown, PlaylistParamsRequest>,
  res: ResponseType,
): Promise<{
  playlist: Playlist;
  prompt: EnhancePlaylistPromptJson;
} | null> => {
  const playlist = await loadPlaylistForOwnerAction(req, res);
  if (!playlist) return null;

  const prompt = parsePromptJson(playlist);

  if (!isEnhancePlaylistPrompt(prompt)) {
    res.status(httpStatus.BAD_REQUEST).json(
      jsonResponse({
        success: false,
        message: "Playlist is not a runnable enhance playlist",
      }),
    );
    return null;
  }

  return { playlist, prompt };
};

const handleEnhanceRunError = (
  err: unknown,
  req: RequestType,
  res: ResponseType,
) =>
  err instanceof EnhanceSourceAccessError
    ? handleNotFound(req, res)
    : handleInternalServerError(err as Error, req, res);

export const handleRunPlaylist = async (
  req: RequestType<unknown, unknown, PlaylistParamsRequest>,
  res: ResponseType,
) => {
  try {
    const loaded = await loadEnhancePlaylistForRun(req, res);
    if (!loaded) return;

    const result = await runEnhancePlaylist({
      ...loaded,
      user: res.locals.user!,
    });

    return res
      .status(httpStatus.OK)
      .json(jsonResponse({ success: true, data: { result } }));
  } catch (err) {
    return handleEnhanceRunError(err, req as RequestType, res);
  }
};

/**
 * What a run would do, optionally with unsaved settings from the body.
 * Writes nothing.
 */
export const handlePreviewRunPlaylist = async (
  req: RequestType<PreviewRunPlaylistRequest, unknown, PlaylistParamsRequest>,
  res: ResponseType,
) => {
  try {
    const loaded = await loadEnhancePlaylistForRun(req, res);
    if (!loaded) return;

    const { playlist, prompt } = loaded;
    const { source_playlist_uuid, params } = req.body ?? {};
    const result = await previewEnhancePlaylist({
      playlist,
      prompt: {
        ...prompt,
        source_playlist_uuid:
          source_playlist_uuid ?? prompt.source_playlist_uuid,
        params: params ?? prompt.params,
      },
      user: res.locals.user!,
    });

    return res
      .status(httpStatus.OK)
      .json(jsonResponse({ success: true, data: { result } }));
  } catch (err) {
    return handleEnhanceRunError(err, req as RequestType, res);
  }
};

export const handleCancelPlaylist = async (
  req: RequestType<unknown, unknown, PlaylistParamsRequest>,
  res: ResponseType,
) => {
  try {
    const playlist = await loadPlaylistForOwnerAction(req, res);
    if (!playlist) return;

    const result = await cancelEnhancePlaylist(playlist.id);

    return res
      .status(httpStatus.OK)
      .json(jsonResponse({ success: true, data: { result } }));
  } catch (err) {
    const error = err as Error;
    return handleInternalServerError(error, req as RequestType, res);
  }
};
