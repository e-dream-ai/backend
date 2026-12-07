import type { Dream } from "entities/Dream.entity";
import type { Keyframe } from "entities/Keyframe.entity";
import type { Playlist } from "entities/Playlist.entity";
import type { UpdateDreamRequest } from "types/dream.types";
import type { UpdateKeyframeRequest } from "types/keyframe.types";
import type { UpdatePlaylistRequest } from "types/playlist.types";

type UpdatableFields<Request, Entity> = readonly (keyof Request &
  keyof Entity)[];

export const DREAM_OWNER_UPDATE_FIELDS = [
  "name",
  "activityLevel",
  "description",
  "prompt",
  "sourceUrl",
  "nsfw",
  "ccbyLicense",
  "render_duration",
  "mediaType",
] as const satisfies UpdatableFields<UpdateDreamRequest, Dream>;

export const DREAM_ADMIN_UPDATE_FIELDS = [
  ...DREAM_OWNER_UPDATE_FIELDS,
  "featureRank",
  "hidden",
  "original_video",
  "status",
] as const satisfies UpdatableFields<UpdateDreamRequest, Dream>;

export const PLAYLIST_OWNER_UPDATE_FIELDS = [
  "name",
  "description",
  "nsfw",
  "loops",
  "transitionTime",
] as const satisfies UpdatableFields<UpdatePlaylistRequest, Playlist>;

export const PLAYLIST_ADMIN_UPDATE_FIELDS = [
  ...PLAYLIST_OWNER_UPDATE_FIELDS,
  "featureRank",
  "hidden",
] as const satisfies UpdatableFields<UpdatePlaylistRequest, Playlist>;

export const KEYFRAME_UPDATE_FIELDS = [
  "name",
] as const satisfies UpdatableFields<UpdateKeyframeRequest, Keyframe>;
