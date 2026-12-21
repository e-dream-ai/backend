import Joi from "joi";
import type { SupportedAlgorithm } from "utils/prompt.util";

const MAX_TEXT_LENGTH = 10000;
const MAX_URL_LENGTH = 2048;
const MAX_DIMENSION = 4096;
const MAX_DURATION_SEC = 60;
const MAX_STEPS = 200;
const MAX_LORAS = 8;
const MAX_ANIMATION_PROMPTS = 500;
const MIN_KEYFRAMES = 2;
const MAX_KEYFRAMES = 8;
const EMPTY_VALUES = ["", null];

export const RESERVED_JOB_FIELDS = [
  "dream_uuid",
  "user_id",
  "use_global_key",
  "infinidream_algorithm",
  "auto_upload",
  "previous_dream_status",
  "run_id",
  "run_started_at",
  "runpod_id",
  "fal_request_id",
  "cancelled_by_user",
  "cancel_runpod",
] as const;

export const SOURCE_DREAM_FIELDS = [
  "source_dream_uuid",
  "end_source_uuid",
  "image",
  "images",
  "last_image",
  "video_uuid",
] as const;

export const dreamUuidSchema = Joi.string().uuid({
  separator: "-",
  wrapper: false,
});

const optional = <Schema extends Joi.Schema>(schema: Schema) =>
  schema.empty(EMPTY_VALUES);

const text = optional(Joi.string().max(MAX_TEXT_LENGTH));
const flag = optional(Joi.boolean());
const numberBetween = (min: number, max: number) =>
  optional(Joi.number().min(min).max(max));
const integerBetween = (min: number, max: number) =>
  optional(Joi.number().integer().min(min).max(max));
const textIn = (...values: string[]) => optional(Joi.string().valid(...values));
const numberIn = (...values: number[]) =>
  optional(Joi.number().valid(...values));

const prompt = text.required();
const seed = integerBetween(-1, Number.MAX_SAFE_INTEGER);
const size = optional(Joi.string().pattern(/^\d{2,5}[*x]\d{2,5}$/i));
const dimension = integerBetween(64, MAX_DIMENSION);
const duration = numberBetween(1, MAX_DURATION_SEC);
const steps = integerBetween(1, MAX_STEPS);
const guidance = numberBetween(0, 100);
const sourceDream = optional(dreamUuidSchema);
const mediaReference = Joi.alternatives().try(
  dreamUuidSchema,
  Joi.string().uri({ scheme: "https" }).max(MAX_URL_LENGTH),
);
const sourceMedia = optional(mediaReference);
const loras = optional(
  Joi.array()
    .max(MAX_LORAS)
    .items(
      Joi.object({
        path: Joi.string().allow("").max(MAX_URL_LENGTH).required(),
        scale: Joi.number().min(-10).max(10).required(),
      }),
    ),
);

const stripped = (fields: readonly string[]): Joi.PartialSchemaMap =>
  Object.fromEntries(fields.map((field) => [field, Joi.any().strip()]));

const settingsBag = (fields: Joi.PartialSchemaMap = {}) =>
  Joi.object({
    ...stripped([...RESERVED_JOB_FIELDS, ...SOURCE_DREAM_FIELDS]),
    ...fields,
  }).unknown(true);

const falImage = Joi.object({
  prompt,
  size,
  seed,
  num_inference_steps: steps,
  enable_prompt_expansion: flag,
  style_scale: numberBetween(0, 10),
  creativity: optional(Joi.string().max(32)),
  source_dream_uuid: sourceMedia,
});

const falVideo = Joi.object({
  prompt,
  source_dream_uuid: sourceMedia.required(),
  end_source_uuid: sourceMedia,
  negative_prompt: text,
  duration,
  cfg_scale: guidance,
});

const wanBase = {
  prompt,
  size,
  width: dimension,
  height: dimension,
  duration,
  num_inference_steps: steps,
  seed,
  negative_prompt: text,
  temperature: numberBetween(0, 10),
  flow_shift: numberBetween(0, 100),
  max_tokens: integerBetween(1, 100000),
  enable_prompt_optimization: flag,
  enable_safety_checker: flag,
};

export const JOB_PARAM_SCHEMAS: Record<SupportedAlgorithm, Joi.ObjectSchema> = {
  animatediff: Joi.object({
    prompts: Joi.object()
      .pattern(/^\d{1,6}$/, Joi.string().allow("").max(MAX_TEXT_LENGTH))
      .max(MAX_ANIMATION_PROMPTS),
    pre_text: text,
    app_text: text,
    frame_count: integerBetween(1, 2000),
    frame_rate: integerBetween(1, 120),
    width: dimension,
    height: dimension,
    steps,
    seed,
    motion_scale: numberBetween(0, 10),
  }),
  deforum: settingsBag({ source_dream_uuid: sourceMedia }),
  discodiffusion: settingsBag({ source_dream_uuid: sourceDream }),
  enhance: Joi.object({
    video_uuid: sourceDream.required(),
    upscale_factor: numberIn(1, 2, 4),
    interpolation_factor: numberIn(1, 2, 4, 8),
    output_fps: numberBetween(0, 120),
    // RIFE's working scale; 0 lets the container pick it from the motion
    rife_scale: numberIn(0, 0.25, 0.5, 1, 2, 4),
    output_format: textIn("mp4", "webm", "avi"),
    tile_size: numberIn(256, 512, 1024, 2048),
    tile_padding: integerBetween(0, 50),
    quality: textIn("low", "medium", "high"),
  }),
  "nvidia-uprez": Joi.object({
    video_uuid: sourceMedia.required(),
    upscale_factor: numberIn(1, 2, 3, 4),
    quality: textIn("LOW", "MEDIUM", "HIGH", "ULTRA"),
  }),
  "qwen-image": Joi.object({
    prompt,
    size,
    seed,
    negative_prompt: text,
    enable_safety_checker: flag,
  }),
  "z-image-turbo": Joi.object({
    prompt,
    image: sourceMedia,
    size,
    strength: numberBetween(0, 1),
    seed,
    output_format: textIn("png", "jpeg", "webp"),
    enable_safety_checker: flag,
  }),
  "wan-t2v": Joi.object(wanBase),
  "wan-i2v": Joi.object({ ...wanBase, image: sourceMedia.required() }),
  "wan-i2v-lora": Joi.object({
    prompt,
    image: sourceMedia,
    last_image: sourceMedia,
    duration,
    seed,
    loras,
    high_noise_loras: loras,
    low_noise_loras: loras,
    enable_safety_checker: flag,
  }),
  "ltx-i2v": Joi.object({
    prompt,
    source_dream_uuid: sourceMedia.required(),
    end_source_uuid: sourceMedia,
    negative_prompt: text,
    duration,
    guidance,
    seed,
    width: dimension,
    height: dimension,
    lora: optional(Joi.string().max(MAX_URL_LENGTH)),
    lora_strength: numberBetween(-10, 10),
    high_noise_loras: loras,
    low_noise_loras: loras,
  }),
  "minimax-h3-animatediff-lora": Joi.object({
    images: Joi.array()
      .items(mediaReference)
      .min(MIN_KEYFRAMES)
      .max(MAX_KEYFRAMES)
      .required(),
    prompt: text,
    prompts: optional(
      Joi.array()
        .items(Joi.string().allow("").max(MAX_TEXT_LENGTH))
        .max(MAX_KEYFRAMES),
    ),
    audio_prompt: text,
    width: dimension,
    height: dimension,
    length: numberIn(56, 73, 90, 107, 124),
    loop: flag,
    seed,
    turbo: flag,
    realism: flag,
    motion_strength: numberBetween(0, 2),
  }),
  "kling-i2v": falVideo,
  "kling-25-i2v": falVideo,
  "flux-schnell": falImage,
  "flux-kontext-i2i": falImage,
  "krea-2-turbo": falImage,
  "krea-2-turbo-style": falImage,
  "krea-2-large": falImage,
};
