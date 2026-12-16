import type Joi from "joi";
import { In } from "typeorm";
import { dreamRepository, userRepository } from "database/repositories";
import type { Dream } from "entities";
import {
  JOB_PARAM_SCHEMAS,
  SOURCE_DREAM_FIELDS,
  dreamUuidSchema,
} from "schemas/job.schema";
import { InvalidJobParamsError } from "utils/cost.util";
import type { PromptJson, SupportedAlgorithm } from "utils/prompt.util";
import { whereVisible } from "utils/visibility.util";

export type JobParams = Readonly<Record<string, unknown>>;

const VALIDATION_OPTIONS: Joi.ValidationOptions = {
  abortEarly: false,
  stripUnknown: true,
};

const SOURCE_NOT_AVAILABLE =
  "A source dream was not found or is not available to you.";

const isDreamUuid = (value: unknown): value is string =>
  typeof value === "string" && !dreamUuidSchema.validate(value).error;

const listInvalidFields = (error: Joi.ValidationError): string =>
  [...new Set(error.details.map((detail) => String(detail.path[0])))].join(
    ", ",
  );

export const buildJobParams = (
  algorithm: SupportedAlgorithm,
  prompt: PromptJson,
): JobParams => {
  const { value, error } = JOB_PARAM_SCHEMAS[algorithm].validate(
    prompt,
    VALIDATION_OPTIONS,
  );

  if (error) {
    throw new InvalidJobParamsError(
      `Invalid generation parameters: ${listInvalidFields(error)}.`,
    );
  }

  return value;
};

export const assertSourceDreamsVisible = async (
  ownerId: number,
  params: JobParams,
): Promise<void> => {
  const uuids = [
    ...new Set(
      SOURCE_DREAM_FIELDS.flatMap((field) => params[field])
        .filter(isDreamUuid)
        .map((uuid) => uuid.toLowerCase()),
    ),
  ];
  if (uuids.length === 0) return;

  const owner = await userRepository.findOne({
    where: { id: ownerId },
    relations: { role: true },
  });
  const visibleCount = owner
    ? await dreamRepository.count({
      where: whereVisible<Dream>(owner, { uuid: In(uuids) }),
    })
    : 0;

  if (visibleCount !== uuids.length) {
    throw new InvalidJobParamsError(SOURCE_NOT_AVAILABLE);
  }
};
