import { createHash } from "crypto";
import type { Readable } from "stream";
import { imageSize } from "image-size";
import {
  IMAGE_MAX_DIMENSIONS,
  MAX_IMAGE_INPUT_PIXELS,
  UNSUPPORTED_IMAGE_MESSAGE,
  UPLOADABLE_IMAGE_TYPES,
  WEBP_EXTENSION,
} from "constants/image.constants";
import { getMimeTypeFromExtension } from "constants/file.constants";
import type {
  ImageDigest,
  ImageInfo,
  ImagePresetName,
  PreparedImageUpload,
} from "types/image.types";

export const digestImageStream = async (
  stream: Readable,
  headerBytes: number,
): Promise<ImageDigest> => {
  const hash = createHash("md5");
  const headerChunks: Buffer[] = [];
  let headerLength = 0;
  let size = 0;

  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    hash.update(buffer);
    size += buffer.length;
    if (headerLength < headerBytes) {
      headerChunks.push(buffer);
      headerLength += buffer.length;
    }
  }

  return {
    md5: hash.digest("hex"),
    size,
    header: Buffer.concat(headerChunks).subarray(0, headerBytes),
  };
};

export const inspectImage = (buffer: Uint8Array): ImageInfo | null => {
  try {
    const { type, width, height, orientation } = imageSize(buffer);
    if (!type || !width || !height) return null;
    return { type, width, height, orientation };
  } catch {
    return null;
  }
};

export const isNormalizedImage = (
  info: ImageInfo,
  preset: ImagePresetName,
): boolean =>
  info.type === WEBP_EXTENSION &&
  (info.orientation === undefined || info.orientation === 1) &&
  Math.max(info.width, info.height) <= IMAGE_MAX_DIMENSIONS[preset];

export const inspectUploadableImage = (
  buffer: Uint8Array,
): ImageInfo | null => {
  const info = inspectImage(buffer);
  if (!info || !UPLOADABLE_IMAGE_TYPES.has(info.type)) return null;
  if (info.width * info.height > MAX_IMAGE_INPUT_PIXELS) return null;
  return info;
};

export const prepareImageUpload = (
  file: Express.Multer.File,
  preset: ImagePresetName,
): PreparedImageUpload => {
  const info = inspectUploadableImage(file.buffer);
  if (!info) throw new Error(UNSUPPORTED_IMAGE_MESSAGE);

  return {
    buffer: file.buffer,
    contentType: getMimeTypeFromExtension(info.type),
    extension: info.type,
    preset,
    needsNormalization: !isNormalizedImage(info, preset),
  };
};
