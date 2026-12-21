import { describe, expect, test } from "vitest";
import { JOB_PARAM_SCHEMAS } from "schemas/job.schema";

const SOURCE = "0b6f3c2e-8d1a-4c5b-9e7f-1a2b3c4d5e6f";
const validate = (
  algorithm: "deforum" | "discodiffusion" | "enhance",
  prompt: object,
) =>
  JOB_PARAM_SCHEMAS[algorithm].validate(prompt, {
    abortEarly: false,
    stripUnknown: true,
  });

describe("deforum job params", () => {
  test.each([SOURCE, "https://media.infinidream.ai/clips/a.mp4"])(
    "keeps source_dream_uuid %s for video input",
    (source) => {
      const { value, error } = validate("deforum", {
        infinidream_algorithm: "deforum",
        source_dream_uuid: source,
        prompts: { 0: "oil paint" },
        max_frames: 48,
      });
      expect(error).toBeUndefined();
      expect(value).toMatchObject({
        source_dream_uuid: source,
        prompts: { 0: "oil paint" },
        max_frames: 48,
      });
    },
  );

  test.each(["not-a-uuid", "http://media.infinidream.ai/a.mp4"])(
    "rejects source_dream_uuid %s",
    (source) => {
      expect(
        validate("deforum", { source_dream_uuid: source }).error,
      ).toBeDefined();
    },
  );

  test("still strips the other source fields and reserved job fields", () => {
    const { value } = validate("deforum", {
      source_dream_uuid: SOURCE,
      image: SOURCE,
      video_uuid: SOURCE,
      dream_uuid: SOURCE,
    });
    expect(value).toEqual({ source_dream_uuid: SOURCE });
  });

  test("a render without a source is unchanged", () => {
    const { value, error } = validate("deforum", { animation_mode: "3D" });
    expect(error).toBeUndefined();
    expect(value).toEqual({ animation_mode: "3D" });
  });
});

describe("discodiffusion job params", () => {
  test("takes a dream UUID as source but not a URL", () => {
    expect(
      validate("discodiffusion", { source_dream_uuid: SOURCE }).value,
    ).toEqual({ source_dream_uuid: SOURCE });
    expect(
      validate("discodiffusion", {
        source_dream_uuid: "https://media.infinidream.ai/a.mp4",
      }).error,
    ).toBeDefined();
  });
});

describe("enhance job params", () => {
  test.each([0, 0.25, 0.5, 1, 2, 4])("keeps rife_scale %s", (scale) => {
    const { value, error } = validate("enhance", {
      video_uuid: SOURCE,
      rife_scale: scale,
    });
    expect(error).toBeUndefined();
    expect(value).toEqual({ video_uuid: SOURCE, rife_scale: scale });
  });

  test.each([0.3, 8, "fast"])("rejects rife_scale %s", (scale) => {
    expect(
      validate("enhance", { video_uuid: SOURCE, rife_scale: scale }).error,
    ).toBeDefined();
  });
});
