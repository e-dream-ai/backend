import { ALLOWED_ORIGINS, CLIENT_MODES } from "constants/api.constants";
import { IncomingHttpHeaders } from "http";
import type { ClientMode, RequestContext } from "types/express.types";
import { validate as isUuid, version as uuidVersion } from "uuid";

export function handleCustomOrigin(
  origin: string | undefined,
  callback: (err: Error | null, success?: boolean) => void,
) {
  // Allow requests with no origin (like mobile apps or curl requests)
  if (!origin || ALLOWED_ORIGINS.has(origin)) return callback(null, true);

  callback(new Error("Not allowed by CORS"));
}

/**
 * The random ID that desktop clients from 0.17.4 on make when first run. It is
 * the same for every way the client runs on one machine (app, screensaver).
 */
const getClientId = (headers: IncomingHttpHeaders): string | undefined => {
  const id = headers["edream-client-id"];
  return typeof id === "string" && isUuid(id) && uuidVersion(id) === 4
    ? id.toLowerCase()
    : undefined;
};

const getClientMode = (headers: IncomingHttpHeaders): ClientMode | undefined =>
  CLIENT_MODES.find((mode) => mode === headers["edream-client-mode"]);

export function getRequestContext(headers: IncomingHttpHeaders) {
  const userAgent: string | undefined = headers["user-agent"];

  const version: string | undefined =
    ((headers["edream-client-version"] ||
      headers["e-dream-client-version"]) as string) ?? "unknown";

  const type: string =
    (
      (headers["edream-client-type"] ||
        headers["e-dream-client-type"]) as string
    )?.toLowerCase() ?? "web";

  // if (!clientVersion || !clientType) {
  //   throw new Error("Missing client version or type.");
  // }

  // if (!Object.values(CLIENT_TYPES).includes(clientType)) {
  //   throw new Error(
  //     `Invalid client type. Allowed types: ${Object.values(CLIENT_TYPES).join(
  //       ", ",
  //     )}`,
  //   );
  // }

  return {
    type,
    version,
    userAgent,
    clientId: getClientId(headers),
    clientMode: getClientMode(headers),
  } satisfies RequestContext;
}
