import type { SerializedRequest } from "pino";
import pinoHttp from "pino-http";

const SECRET_REQUEST_HEADERS = [
  "authorization",
  "cookie",
  "x-api-key",
  "x-internal-key",
  "x-email-secret",
];

const REDACTED_PATHS = [
  ...SECRET_REQUEST_HEADERS.map((header) => `req.headers["${header}"]`),
  `res.headers["set-cookie"]`,
];

const withoutQueryString = (url: string): string => url.split("?", 1)[0];

export const httpLogger = pinoHttp({
  redact: REDACTED_PATHS,
  serializers: {
    req: (request: SerializedRequest) => ({
      ...request,
      url: withoutQueryString(request.url),
      query: undefined,
    }),
  },
});
