import type {
  FindOptionsSelect,
  FindOptionsWhere,
  ObjectLiteral,
  SelectQueryBuilder,
} from "typeorm";
import type { Dream, Playlist, User } from "entities";
import { isAdmin } from "utils/user.util";

type VisibleEntity = Dream | Playlist;

type ContentOwnership = {
  userId?: number | null;
  user?: Pick<User, "id"> | null;
};

type ContentVisibility = ContentOwnership &
  Pick<VisibleEntity, "hidden" | "nsfw">;

type VisibilityCondition = {
  userId?: number;
  hidden?: false;
  nsfw?: false;
};

export const PUBLIC_USER_COLUMNS = {
  id: true,
  uuid: true,
  name: true,
  description: true,
  avatar: true,
} as const satisfies FindOptionsSelect<User>;

export const PUBLIC_USER_FIELDS = Object.keys(
  PUBLIC_USER_COLUMNS,
) as (keyof typeof PUBLIC_USER_COLUMNS)[];

export const isContentOwner = (
  viewer: Pick<User, "id">,
  content: ContentOwnership,
): boolean => (content.userId ?? content.user?.id) === viewer.id;

export const canViewContent = (
  viewer: User,
  content: ContentVisibility,
): boolean =>
  isContentOwner(viewer, content) ||
  isAdmin(viewer) ||
  (!content.hidden && (!content.nsfw || Boolean(viewer.nsfw)));

const getVisibilityConditions = (viewer: User): VisibilityCondition[] => {
  if (isAdmin(viewer)) return [{}];

  return [
    { userId: viewer.id },
    viewer.nsfw ? { hidden: false } : { hidden: false, nsfw: false },
  ];
};

export const whereVisible = <Entity extends VisibleEntity>(
  viewer: User,
  where: FindOptionsWhere<Entity> | FindOptionsWhere<Entity>[],
): FindOptionsWhere<Entity>[] => {
  const conditions = getVisibilityConditions(viewer);

  return (Array.isArray(where) ? where : [where]).flatMap((base) =>
    conditions.map((condition) => ({ ...base, ...condition })),
  );
};

export const andWhereVisible = <Entity extends ObjectLiteral>(
  query: SelectQueryBuilder<Entity>,
  alias: string,
  viewer: User,
): SelectQueryBuilder<Entity> => {
  if (isAdmin(viewer)) return query;

  const isPublic = viewer.nsfw
    ? `${alias}.hidden = false`
    : `${alias}.hidden = false AND ${alias}.nsfw = false`;

  return query.andWhere(`(${alias}.userId = :viewerId OR (${isPublic}))`, {
    viewerId: viewer.id,
  });
};

export const getListOwnerUUID = (
  viewer: User,
  requestedUUID?: string,
): string | undefined =>
  requestedUUID ?? (isAdmin(viewer) ? undefined : viewer.uuid);
