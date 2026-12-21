import { randomUUID } from "crypto";
import appDataSource from "database/app-data-source";
import {
  ApiKey,
  Dream,
  EditorProject,
  FeedItem,
  Keyframe,
  Playlist,
  PlaylistItem,
  PlaylistKeyframe,
  Role,
  User,
} from "entities";
import { ROLES } from "constants/role.constants";
import { DreamStatusType } from "types/dream.types";
import { EditorId } from "types/editor-project.types";
import { FeedItemType } from "types/feed-item.types";
import { PlaylistItemType } from "types/playlist.types";
import type { RoleType } from "types/role.types";
import { hashApiKey } from "utils/crypto.util";

/**
 * Rows for the tests. Every test makes its own users and content and only
 * looks at those, so tests can share a database and nothing is ever deleted.
 */

export type Actor = { user: User; apiKey: string };

const repository = <Entity extends object>(entity: new () => Entity) =>
  appDataSource.getRepository(entity);

export const createActor = async (
  role: RoleType = ROLES.CREATOR_GROUP,
  fields: Partial<User> = {},
): Promise<Actor> => {
  const unique = randomUUID();
  const user = await repository(User).save(
    repository(User).create({
      email: `${unique}@example.com`,
      name: `user ${unique.slice(0, 8)}`,
      cognitoId: `cognito-${unique}`,
      workOSId: `workos-${unique}`,
      role: await repository(Role).findOneByOrFail({ name: role }),
      ...fields,
    }),
  );
  const apiKey = randomUUID();
  await repository(ApiKey).insert({
    user: { id: user.id },
    hash: hashApiKey(apiKey),
    apikey: "unused",
    iv: "unused",
  });
  return { user, apiKey };
};

export const createAdmin = () => createActor(ROLES.ADMIN_GROUP);

/** A processed, public dream, unless the fields say otherwise. */
export const createDream = async (
  owner: Actor,
  {
    prompt,
    ...fields
  }: Omit<Partial<Dream>, "prompt"> & {
    prompt?: object;
  } = {},
): Promise<Dream> =>
  repository(Dream).save(
    repository(Dream).create({
      name: "a dream",
      status: DreamStatusType.PROCESSED,
      prompt: prompt && JSON.stringify(prompt),
      ...fields,
      user: owner.user,
    }),
  );

export const createPlaylist = async (
  owner: Actor,
  {
    prompt,
    ...fields
  }: Omit<Partial<Playlist>, "prompt"> & {
    prompt?: object;
  } = {},
): Promise<Playlist> =>
  repository(Playlist).save(
    repository(Playlist).create({
      name: "a playlist",
      prompt: prompt && JSON.stringify(prompt),
      ...fields,
      user: owner.user,
    }),
  );

const isDream = (content: Dream | Playlist): content is Dream =>
  content instanceof Dream;

/** Puts the content in the playlist, in the given order. */
export const fillPlaylist = async (
  playlist: Playlist,
  contents: (Dream | Playlist)[],
): Promise<PlaylistItem[]> =>
  repository(PlaylistItem).save(
    contents.map((content, order) =>
      repository(PlaylistItem).create({
        playlist: { id: playlist.id },
        order,
        ...(isDream(content)
          ? { type: PlaylistItemType.DREAM, dreamItem: { id: content.id } }
          : {
            type: PlaylistItemType.PLAYLIST,
            playlistItem: { id: content.id },
          }),
      }),
    ),
  );

export const createKeyframe = async (
  owner: Actor,
  name = "a keyframe",
): Promise<Keyframe> =>
  repository(Keyframe).save(
    repository(Keyframe).create({ name, user: owner.user }),
  );

export const createFeedItem = async (
  owner: Actor,
  content: Dream | Playlist,
): Promise<FeedItem> =>
  repository(FeedItem).save(
    repository(FeedItem).create({
      user: owner.user,
      ...(isDream(content)
        ? { type: FeedItemType.DREAM, dreamItem: { id: content.id } }
        : { type: FeedItemType.PLAYLIST, playlistItem: { id: content.id } }),
    }),
  );

export const createEditorProject = async (
  owner: Actor,
  playlist: Playlist,
): Promise<EditorProject> =>
  repository(EditorProject).save(
    repository(EditorProject).create({
      name: playlist.name ?? "a project",
      editorId: Object.values(EditorId)[0],
      state: {},
      user: owner.user,
      playlist: { id: playlist.id },
    }),
  );

/** The stored dream, also when it is deleted, with all its columns. */
export const storedDream = (uuid: string): Promise<Dream> =>
  repository(Dream).findOneOrFail({
    where: { uuid },
    relations: { startKeyframe: true, endKeyframe: true },
    withDeleted: true,
  });

export const storedPlaylist = (uuid: string): Promise<Playlist> =>
  repository(Playlist).findOneOrFail({ where: { uuid }, withDeleted: true });

/** Items that are still in the playlist, in order. */
export const storedItems = (playlist: Playlist): Promise<PlaylistItem[]> =>
  repository(PlaylistItem).find({
    where: { playlist: { id: playlist.id } },
    relations: { dreamItem: true, playlistItem: true },
    order: { order: "ASC", id: "ASC" },
  });

export const storedKeyframes = (
  playlist: Playlist,
): Promise<PlaylistKeyframe[]> =>
  repository(PlaylistKeyframe).find({
    where: { playlist: { id: playlist.id } },
    relations: { keyframe: true },
    order: { order: "ASC", id: "ASC" },
  });

export const creditsOf = async (actor: Actor): Promise<number> =>
  Number(
    (await repository(User).findOneByOrFail({ id: actor.user.id }))
      .providerCreditsUsd,
  );

/** Moves `updated_at` back, which TypeORM sets itself on a normal update. */
export const ageDream = (dream: Dream, seconds: number) =>
  appDataSource.query(
    `UPDATE dream SET updated_at = now() - make_interval(secs => $2) WHERE id = $1`,
    [dream.id, seconds],
  );

/**
 * Read with SQL: on a loaded dream the column transformer gives NaN, not null,
 * when there is no cost.
 */
export const reservedCostOf = async (dream: Dream): Promise<number | null> => {
  const [{ cost }] = await appDataSource.query(
    `SELECT "reservedCostUsd" AS cost FROM dream WHERE id = $1`,
    [dream.id],
  );
  return cost === null ? null : Number(cost);
};
