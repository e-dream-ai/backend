import env from "shared/env";

export enum ContentType {
  json = "json",
  none = "none",
}

export const CONTENT_TYPES = {
  [ContentType.json]: "application/json; charset=UTF-8",
  [ContentType.none]: "",
};

export const getRequestHeaders = ({
  contentType = ContentType.none,
}: {
  contentType?: ContentType;
}) => {
  let contentTypeHeader = {};

  if (contentType !== ContentType.none) {
    contentTypeHeader = { "Content-type": CONTENT_TYPES[contentType] };
  }
  return {
    ...contentTypeHeader,
    "Access-Control-Allow-Origin": "*",
  };
};

export const ALLOWED_METHODS = [
  "GET",
  "HEAD",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
];

export const ALLOWED_HEADERS = [
  "Content-Type",
  "Authorization",
  "Access-Control-Allow-Origin",
  "Access-Control-Allow-Credentials",
  "E-Dream-Client-Type",
  "Edream-Client-Type",
  "E-Dream-Client-Version",
  "Edream-Client-Version",
];

export const ALLOWED_ORIGINS: ReadonlySet<string> = new Set([
  ...[env.FRONTEND_URL, env.STUDIO_URL]
    .filter((value): value is string => Boolean(value))
    .map((value) => new URL(value).origin),
  ...env.EXTRA_ALLOWED_ORIGINS,
]);

/** How a desktop client is running */
export const CLIENT_MODES = ["app", "screensaver", "wallpaper"] as const;

export const CLIENT_TYPES = {
  WEB: "web",
  DESKTOP: "desktop",
  REACT: "react",
};
