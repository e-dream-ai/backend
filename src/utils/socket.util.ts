import appDataSource from "database/app-data-source";
import { Dream, Playlist, User } from "entities";
import { canViewContent } from "utils/visibility.util";
/**
 * Repositories
 */
const userRepository = appDataSource.getRepository(User);
const dreamRepository = appDataSource.getRepository(Dream);
const playlistRepository = appDataSource.getRepository(Playlist);

const findPlaylist = (uuid?: string) =>
  uuid
    ? playlistRepository.findOne({ where: { uuid }, relations: { user: true } })
    : null;

const saveCurrentPlaylist = async (user: User, playlist: Playlist) => {
  await userRepository.update(user?.id, { currentPlaylist: playlist });

  return playlist;
};

export const setUserCurrentDream = async (
  user: User,
  uuid?: string,
  persist = true,
) => {
  if (!uuid) return;

  const dreamExists = await dreamRepository.findOne({
    where: { uuid },
  });

  if (!dreamExists || !canViewContent(user, dreamExists)) return;

  if (persist) {
    await userRepository.update(user?.id, { currentDream: dreamExists });
  }

  return dreamExists;
};

export const setUserCurrentPlaylist = async (user: User, uuid?: string) => {
  const playlist = await findPlaylist(uuid);

  if (!playlist || !canViewContent(user, playlist)) return;

  return saveCurrentPlaylist(user, playlist);
};

export const setUserDefaultPlaylist = async (user: User, uuid?: string) => {
  const playlist = await findPlaylist(uuid);

  if (!playlist) return;

  return saveCurrentPlaylist(user, playlist);
};

export const removeUserCurrentPlaylist = async (user: User) => {
  await userRepository.update(user?.id, { currentPlaylist: null });
};
