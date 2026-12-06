import { Dream, Keyframe, User } from "entities";
import {
  FindOptionsRelations,
  FindOptionsSelect,
  FindOptionsWhere,
} from "typeorm";
import { getUserSelectedColumns } from "./user.util";
import { PUBLIC_USER_COLUMNS, canViewContent } from "./visibility.util";
import appDataSource from "database/app-data-source";

const keyframeRepository = appDataSource.getRepository(Keyframe);

const KEYFRAME_DREAM_COLUMNS: FindOptionsSelect<Dream> = {
  id: true,
  userId: true,
  uuid: true,
  name: true,
  thumbnail: true,
  video: true,
  status: true,
  mediaType: true,
  nsfw: true,
  hidden: true,
  created_at: true,
  updated_at: true,
  user: PUBLIC_USER_COLUMNS,
  displayedOwner: PUBLIC_USER_COLUMNS,
};

export const getKeyframeSelectedColumns = ({
  userEmail,
}: {
  userEmail?: boolean;
} = {}): FindOptionsSelect<Keyframe> => {
  return {
    id: true,
    userId: true,
    uuid: true,
    name: true,
    image: true,
    created_at: true,
    updated_at: true,
    deleted_at: true,
    user: getUserSelectedColumns({ userEmail }),
    displayedOwner: PUBLIC_USER_COLUMNS,
    dreamsStartingWith: KEYFRAME_DREAM_COLUMNS,
    dreamsEndingWith: KEYFRAME_DREAM_COLUMNS,
  };
};

export const keepVisibleKeyframeDreams = (
  keyframe: Keyframe,
  viewer: User,
): Keyframe => {
  const isVisible = (dream: Dream) => canViewContent(viewer, dream);

  keyframe.dreamsStartingWith = keyframe.dreamsStartingWith?.filter(isVisible);
  keyframe.dreamsEndingWith = keyframe.dreamsEndingWith?.filter(isVisible);
  keyframe.dreams = keyframe.dreams?.filter(isVisible);

  return keyframe;
};

export const getKeyframeFindOptionsRelations =
  (): FindOptionsRelations<Keyframe> => {
    return {
      playlistKeyframes: true,
      user: true,
      displayedOwner: true,
      dreamsEndingWith: {
        user: true,
        displayedOwner: true,
      },
      dreamsStartingWith: {
        user: true,
        displayedOwner: true,
      },
    };
  };

export const findOneKeyframe = async ({
  where,
  select,
}: {
  where: FindOptionsWhere<Keyframe> | FindOptionsWhere<Keyframe>[];
  select: FindOptionsSelect<Keyframe>;
}): Promise<Keyframe | null> => {
  const keyframe = await keyframeRepository.findOne({
    where: where,
    select: select,
    relations: getKeyframeFindOptionsRelations(),
  });

  return keyframe;
};
