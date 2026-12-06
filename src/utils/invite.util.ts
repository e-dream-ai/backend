import { randomInt } from "crypto";
import env from "shared/env";
import appDataSource from "database/app-data-source";
import { Invite } from "entities";
import { Role } from "entities/Role.entity";
import { FindOptionsRelations, FindOptionsSelect, MoreThan } from "typeorm";
import { sendEmail } from "./ses.util";
import { ROLES } from "constants/role.constants";
import {
  INVITE_CODE_CHARACTERS,
  INVITE_CODE_LENGTH,
} from "constants/invite.constants";
import { getEmailPrefix } from "./email.util";

/**
 * Repositories
 */
const inviteRepository = appDataSource.getRepository(Invite);

/**
 * generates a random alphanumeric code
 * @param length
 * @returns generated code
 */
export const generateRandomCode = (
  codeLength: number = INVITE_CODE_LENGTH.DEFAULT,
): string =>
  Array.from({ length: codeLength }, () =>
    INVITE_CODE_CHARACTERS.charAt(randomInt(INVITE_CODE_CHARACTERS.length)),
  ).join("");

/**
 * generates a invite
 * @param size
 * @returns generated invite
 */
export const generateInvite = async ({
  signupRole,
  size = 1,
  /**
   * default code lenght
   */
  codeLength = INVITE_CODE_LENGTH.DEFAULT,
}: {
  signupRole: Role;
  size?: number;
  codeLength?: number;
}): Promise<Invite> => {
  const invite = new Invite();
  let code: string,
    codeExists = false;

  while (!codeExists) {
    code = generateRandomCode(codeLength);
    const foundInvite = await inviteRepository.findOne({ where: { code } });
    if (!foundInvite) {
      codeExists = true;
    }
  }
  invite.signupRole = signupRole;
  invite.code = code!;
  invite.size = size;
  const createdInvite = await inviteRepository.save(invite);

  return createdInvite;
};

/**
 * generates a invite
 * @param code
 * @param size
 * @returns generated invite, return undefined if invite with that code already exists
 */
export const createInviteFromCode = async ({
  signupRole,
  code,
  size = 1,
}: {
  signupRole: Role;
  code: string;
  size?: number;
}): Promise<Invite | undefined> => {
  const foundInvite = await inviteRepository.findOne({ where: { code } });

  if (foundInvite) {
    return undefined;
  }

  const invite = new Invite();
  invite.signupRole = signupRole;
  invite.code = code;
  invite.size = size;
  const createdInvite = await inviteRepository.save(invite);

  return createdInvite;
};

export const findUsableInvite = (code: string): Promise<Invite | null> =>
  inviteRepository.findOne({
    where: { code, size: MoreThan(0) },
    relations: { signupRole: true },
  });

export const consumeInvite = async (invite: Invite): Promise<boolean> => {
  const { affected } = await inviteRepository.decrement(
    { id: invite.id, size: MoreThan(0) },
    "size",
    1,
  );

  return Boolean(affected);
};

/**
 *
 * @returns Invite selected columns object
 */
export const getInviteSelectedColumns = (): FindOptionsSelect<Invite> => {
  return {
    id: true,
    code: true,
    size: true,
    created_at: true,
    updated_at: true,
  };
};

/**
 *
 * @returns invite find options relations
 */
export const getInviteFindOptionsRelations =
  (): FindOptionsRelations<Invite> => {
    return {
      signupRole: true,
    };
  };

/**
 *
 * @param code
 * @returns
 */
export const sendInviteEmail = async ({
  invite,
  email,
}: {
  invite: Invite;
  email?: string;
}): Promise<void> => {
  if (!email) {
    return;
  }

  const searchParams = new URLSearchParams();
  searchParams.append("email", email);

  const codeLink = `<a href="${
    invite.signupUrl
  }&${searchParams.toString()}" target="_blank"><b>${invite.code}</b></a>`;

  const EMAIL_PREFIX = getEmailPrefix();
  const INVITE_SUBJECT = `${EMAIL_PREFIX}e-dream private alpha invitation`;
  const USER_BODY = `
    <html>
      <body>
        <p>We invite you to discover and experience the latest generative AI animations from the greatest artists!</p>
        <p>To accept, click ${codeLink}</p>
      </body>
    </html>
  `;

  const CREATOR_BODY = `
    <html>
      <body>
        <p>We invite you to discover and experience the latest generative AI animations from the greatest artists!</p>
        <p>You are pre-approved as a creator who can share their own work as well.</p>
        <p>To accept, click ${codeLink}</p>
      </body>
    </html>
  `;

  const body =
    invite.signupRole?.name === ROLES.CREATOR_GROUP ? CREATOR_BODY : USER_BODY;

  await sendEmail({
    toAddresses: [email],
    subject: INVITE_SUBJECT,
    bodyHtml: body,
    fromAddress: env.AWS_SES_EMAIL_IDENTITY,
  });
};
