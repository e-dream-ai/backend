import type {
  FindOptionsRelations,
  FindOptionsSelect,
  FindOptionsWhere,
} from "typeorm";
import { userRepository } from "database/repositories";
import type { User } from "entities";
import { getDreamSelectedColumns } from "utils/dream.util";
import { getPlaylistSelectedColumns } from "utils/playlist.util";
import { PUBLIC_USER_COLUMNS, canViewContent } from "utils/visibility.util";

const SESSION_USER_RELATIONS: FindOptionsRelations<User> = {
  role: true,
  currentPlaylist: { user: true, displayedOwner: true },
  currentDream: {
    user: true,
    displayedOwner: true,
    endKeyframe: true,
    startKeyframe: true,
  },
};

const getSessionUserSelect = (): FindOptionsSelect<User> => ({
  currentPlaylist: {
    ...getPlaylistSelectedColumns(),
    user: PUBLIC_USER_COLUMNS,
    displayedOwner: PUBLIC_USER_COLUMNS,
  },
  currentDream: {
    ...getDreamSelectedColumns({ startKeyframe: true, endKeyframe: true }),
    user: PUBLIC_USER_COLUMNS,
    displayedOwner: PUBLIC_USER_COLUMNS,
  },
});

export const findSessionUser = async (
  where: FindOptionsWhere<User>,
): Promise<User | null> => {
  const user = await userRepository.findOne({
    where,
    relations: SESSION_USER_RELATIONS,
    select: getSessionUserSelect(),
  });

  if (user?.currentDream && !canViewContent(user, user.currentDream)) {
    user.currentDream = null;
  }

  return user;
};
