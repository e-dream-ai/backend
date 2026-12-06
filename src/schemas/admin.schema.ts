import Joi from "joi";

const ADMIN_CONTEXT = "$isUserAdmin";

export const forbiddenUnlessAdmin = <T extends Joi.AnySchema>(schema: T): T =>
  schema.when(ADMIN_CONTEXT, { is: true, otherwise: Joi.forbidden() });

export const strippedUnlessAdmin = <T extends Joi.AnySchema>(schema: T): T =>
  schema.when(ADMIN_CONTEXT, { is: true, otherwise: Joi.any().strip() });
