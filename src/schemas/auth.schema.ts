import Joi from "joi";
import type {
  CreatePasswordResetV2,
  UserCallbackV2,
  UserLoginCredentialsV2,
  UserMagicLoginCredentialsV2,
  UserSignUpCredentialsV2,
} from "types/auth.types";

export const callbackSchemaV2 = {
  query: Joi.object<UserCallbackV2>().keys({
    code: Joi.string().required(),
  }),
};

export const loginSchemaV2 = {
  body: Joi.object<UserLoginCredentialsV2>().keys({
    email: Joi.string().required().email(),
    password: Joi.string().required().min(6),
  }),
};

export const magicSchemaV2 = {
  body: Joi.object<UserMagicLoginCredentialsV2>().keys({
    email: Joi.string().required().email(),
    code: Joi.string(),
  }),
};

export const signupSchemaV2 = {
  body: Joi.object<UserSignUpCredentialsV2>({
    email: Joi.string().required().email(),
    firstname: Joi.string().required().max(50),
    lastname: Joi.string().required().max(50),
    // password: Joi.string().required().min(10),
    code: Joi.string().allow("").optional(),
  }),
};

export const createPasswordResetV2 = {
  body: Joi.object<CreatePasswordResetV2>({
    email: Joi.string().required().email(),
  }),
};
