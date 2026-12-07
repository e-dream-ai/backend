import type { ImagePresetName } from "types/image.types";

export const IMAGE_MAX_DIMENSIONS = {
  dream: 4096,
  thumbnail: 2048,
  avatar: 1024,
} as const satisfies Record<ImagePresetName, number>;

export const WEBP_EXTENSION = "webp";
export const MAX_IMAGE_INPUT_BYTES = 25 * 1024 * 1024;
export const MAX_IMAGE_INPUT_PIXELS = 50_000_000;
export const UPLOADABLE_IMAGE_TYPES: ReadonlySet<string> = new Set([
  "jpg",
  "png",
  WEBP_EXTENSION,
  "gif",
  "tiff",
]);
export const UNSUPPORTED_IMAGE_MESSAGE =
  "Image not supported. Upload a JPEG, PNG, WebP, GIF or TIFF image.";
export const IMAGE_HEADER_BYTES = 64 * 1024;
export const IMAGE_READ_TIMEOUT_MS = 30_000;
