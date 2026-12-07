import Joi from "joi";
import {
  GetInvitesQuery,
  CreateInviteRequest,
  InvalidateInviteQuery,
} from "types/invite.types";
import {
  INVITE_CODE_CHARACTERS,
  INVITE_CODE_LENGTH,
} from "constants/invite.constants";

export const inviteQuerySchema = {
  query: Joi.object<GetInvitesQuery>().keys({
    take: Joi.number(),
    skip: Joi.number(),
  }),
};

export const createInviteSchema = {
  body: Joi.object<CreateInviteRequest>().keys({
    code: Joi.string()
      .max(INVITE_CODE_LENGTH.MAX)
      .pattern(new RegExp(`^[${INVITE_CODE_CHARACTERS}]*$`))
      .messages({
        "string.pattern.base":
          "Code should contain A-Z and 0-9 (excluding I and O)",
      }),
    size: Joi.number().integer().positive().greater(0),
    codeLength: Joi.number()
      .integer()
      .min(INVITE_CODE_LENGTH.MIN)
      .max(INVITE_CODE_LENGTH.MAX),
    email: Joi.string().email(),
    roleId: Joi.number().required(),
  }),
};

export const invalidateInviteSchema = {
  query: Joi.object<InvalidateInviteQuery>().keys({
    id: Joi.number(),
  }),
};
