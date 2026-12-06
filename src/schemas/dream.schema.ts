import Joi from "joi";
import { CompletedPart } from "@aws-sdk/client-s3";
import {
  ALLOWED_IMAGE_TYPES,
  ALLOWED_VIDEO_TYPES,
  MAX_MULTIPART_PARTS,
} from "constants/file.constants";
import {
  AbortMultipartUploadDreamRequest,
  CompleteMultipartUploadDreamRequest,
  CreateDreamRequest,
  CreateMultipartUploadDreamRequest,
  CreateMultipartUploadFileRequest,
  DreamFileType,
  DreamMediaType,
  DreamParamsRequest,
  DreamStatusType,
  GetDreamsQuery,
  RefreshMultipartUploadUrlRequest,
  SetDreamStatusFailedRequest,
  UpdateDreamProcessedRequest,
  UpdateDreamRequest,
} from "types/dream.types";
import { RequestValidationSchema } from "types/validator.types";
import {
  forbiddenUnlessAdmin,
  strippedUnlessAdmin,
} from "schemas/admin.schema";

const sourceUrlSchema = Joi.alternatives()
  .try(
    Joi.string()
      .uri({ scheme: ["http", "https"], allowRelative: false })
      .max(500),
    Joi.string().uuid(),
  )
  .optional()
  .allow("")
  .messages({
    "alternatives.match": "Source must be a valid http(s) URL or a dream UUID.",
  });

export const requestDreamSchema: RequestValidationSchema = {
  params: Joi.object<DreamParamsRequest>().keys({
    uuid: Joi.string().uuid().required(),
  }),
};

export const createDreamSchema: RequestValidationSchema = {
  body: Joi.object<CreateDreamRequest>().keys({
    name: Joi.string().required(),
    prompt: Joi.alternatives()
      .try(Joi.string().max(30000), Joi.object())
      .optional(),
    description: Joi.string().optional().allow("").max(4000),
    sourceUrl: sourceUrlSchema,
    nsfw: Joi.boolean(),
    hidden: forbiddenUnlessAdmin(Joi.boolean()),
    ccbyLicense: Joi.boolean(),
    draft: Joi.boolean().optional(),
    mediaType: Joi.string()
      .valid(...Object.values(DreamMediaType))
      .optional(),
  }),
};

export const getDreamsSchema: RequestValidationSchema = {
  query: Joi.object<GetDreamsQuery>().keys({
    status: Joi.string().valid(...Object.values(DreamStatusType)),
    skip: Joi.number(),
    take: Joi.number(),
    userUUID: Joi.string(),
  }),
};

export const getMyDreamsSchema: RequestValidationSchema = {
  query: Joi.object().keys({
    take: Joi.number(),
    skip: Joi.number(),
    search: Joi.string().allow("").optional(),
    mediaType: Joi.string()
      .valid(...Object.values(DreamMediaType))
      .optional(),
    userUUID: Joi.string().uuid().optional(),
  }),
};

export const updateDreamSchema: RequestValidationSchema = {
  body: Joi.object<UpdateDreamRequest>().keys({
    name: Joi.string(),
    activityLevel: Joi.number(),
    featureRank: strippedUnlessAdmin(Joi.number().integer()),
    displayedOwner: Joi.number().greater(0),
    user: forbiddenUnlessAdmin(Joi.string().uuid()),
    description: Joi.string().optional().allow("").max(4000),
    prompt: Joi.string().optional().allow("").max(30000),
    sourceUrl: sourceUrlSchema,
    nsfw: Joi.boolean(),
    hidden: forbiddenUnlessAdmin(Joi.boolean()),
    ccbyLicense: Joi.boolean(),
    startKeyframe: Joi.string().uuid().allow(null),
    endKeyframe: Joi.string().uuid().allow(null),
    render_duration: Joi.number().integer(),
    mediaType: Joi.string()
      .valid(...Object.values(DreamMediaType))
      .optional(),
    original_video: forbiddenUnlessAdmin(Joi.string().max(1024)),
    status: forbiddenUnlessAdmin(
      Joi.string().valid(...Object.values(DreamStatusType)),
    ),
  }),
  params: Joi.object<DreamParamsRequest>().keys({
    uuid: Joi.string().uuid().required(),
  }),
};

export const updateDreamProcessedSchema: RequestValidationSchema = {
  body: Joi.object<UpdateDreamProcessedRequest>().keys({
    activityLevel: Joi.number(),
    processedVideoFPS: Joi.number(),
    processedVideoFrames: Joi.number().integer(),
    processedVideoSize: Joi.number().integer(),
    processedMediaWidth: Joi.number().integer(),
    processedMediaHeight: Joi.number().integer(),
    render_duration: Joi.number().integer(),
    filmstrip: Joi.array<number>(),
    md5: Joi.string(),
    mediaType: Joi.string()
      .valid(...Object.values(DreamMediaType))
      .optional(),
  }),
  params: Joi.object<DreamParamsRequest>().keys({
    uuid: Joi.string().uuid().required(),
  }),
};

export const createMultipartUploadDreamSchema: RequestValidationSchema = {
  body: Joi.object<CreateMultipartUploadDreamRequest>().keys({
    /**
     * uuid not required since this endpoint may be used to update a dream file
     */
    uuid: Joi.string().uuid(),
    name: Joi.string(),
    extension: Joi.string()
      .valid(...ALLOWED_VIDEO_TYPES, ...ALLOWED_IMAGE_TYPES)
      .required(),
    parts: Joi.number()
      .greater(0)
      .integer()
      .max(MAX_MULTIPART_PARTS)
      .required(),
    description: Joi.string().optional().allow("").max(4000),
    sourceUrl: Joi.string()
      .uri({
        scheme: ["http", "https"],
        allowRelative: false,
      })
      .optional()
      .allow("")
      .max(500)
      .messages({
        "string.uri":
          "Invalid URL format. URL must start with http:// or https://",
      }),
    nsfw: Joi.boolean(),
    hidden: forbiddenUnlessAdmin(Joi.boolean()),
    ccbyLicense: Joi.boolean(),
    mediaType: Joi.string()
      .valid(...Object.values(DreamMediaType))
      .optional(),
  }),
};

export const createMultipartUploadFileSchema: RequestValidationSchema = {
  body: Joi.object<CreateMultipartUploadFileRequest>().keys({
    type: Joi.string()
      .valid(...Object.values(DreamFileType))
      .required(),
    extension: Joi.string()
      .valid(...ALLOWED_VIDEO_TYPES, ...ALLOWED_IMAGE_TYPES)
      .required(),
    parts: Joi.number()
      .greater(0)
      .integer()
      .max(MAX_MULTIPART_PARTS)
      .required(),
    frameNumber: Joi.number().when("type", {
      is: DreamFileType.FILMSTRIP,
      then: Joi.required(),
      otherwise: Joi.forbidden(),
    }),
    processed: Joi.boolean().when("type", {
      is: DreamFileType.DREAM,
      then: Joi.boolean(),
      otherwise: Joi.forbidden(),
    }),
  }),
  params: Joi.object<DreamParamsRequest>().keys({
    uuid: Joi.string().uuid().required(),
  }),
};

export const refreshMultipartUploadUrlSchema: RequestValidationSchema = {
  body: Joi.object<RefreshMultipartUploadUrlRequest>().keys({
    uploadId: Joi.string().required(),
    type: Joi.string()
      .valid(...Object.values(DreamFileType))
      .required(),
    part: Joi.number().required(),
    extension: Joi.string()
      .valid(...ALLOWED_VIDEO_TYPES, ...ALLOWED_IMAGE_TYPES)
      .required(),
    frameNumber: Joi.number().when("type", {
      is: DreamFileType.FILMSTRIP,
      then: Joi.required(),
      otherwise: Joi.forbidden(),
    }),
    processed: Joi.boolean().when("type", {
      is: DreamFileType.DREAM,
      then: Joi.boolean(),
      otherwise: Joi.forbidden(),
    }),
  }),
  params: Joi.object<DreamParamsRequest>().keys({
    uuid: Joi.string().uuid().required(),
  }),
};

export const completeMultipartUploadDreamSchema: RequestValidationSchema = {
  body: Joi.object<CompleteMultipartUploadDreamRequest>().keys({
    type: Joi.string()
      .valid(...Object.values(DreamFileType))
      .required(),
    extension: Joi.string()
      .valid(...ALLOWED_VIDEO_TYPES, ...ALLOWED_IMAGE_TYPES)
      .required(),
    uploadId: Joi.string().required(),
    parts: Joi.array<CompletedPart>().max(MAX_MULTIPART_PARTS).required(),
    frameNumber: Joi.number().when("type", {
      is: DreamFileType.FILMSTRIP,
      then: Joi.required(),
      otherwise: Joi.forbidden(),
    }),
    processed: Joi.boolean().when("type", {
      is: DreamFileType.DREAM,
      then: Joi.boolean(),
      otherwise: Joi.forbidden(),
    }),
    name: Joi.string().when("type", {
      is: DreamFileType.DREAM,
      then: Joi.string(),
      otherwise: Joi.forbidden(),
    }),
  }),
  params: Joi.object<DreamParamsRequest>().keys({
    uuid: Joi.string().uuid().required(),
  }),
};

export const abortMultipartUploadDreamSchema: RequestValidationSchema = {
  body: Joi.object<AbortMultipartUploadDreamRequest>().keys({
    extension: Joi.string()
      .valid(...ALLOWED_VIDEO_TYPES)
      .required(),
    uploadId: Joi.string().required(),
  }),
  params: Joi.object<DreamParamsRequest>().keys({
    uuid: Joi.string().uuid().required(),
  }),
};

export const setDreamStatusFailedSchema: RequestValidationSchema = {
  body: Joi.object<SetDreamStatusFailedRequest>().keys({
    error: Joi.string().optional().allow("").max(10000),
  }),
  params: Joi.object<DreamParamsRequest>().keys({
    uuid: Joi.string().uuid().required(),
  }),
};
