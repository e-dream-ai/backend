import { ALLOWED_ORIGINS } from "constants/api.constants";
import { IncomingHttpHeaders } from "http";

export function handleCustomOrigin(
  origin: string | undefined,
  callback: (err: Error | null, success?: boolean) => void,
) {
  // Allow requests with no origin (like mobile apps or curl requests)
  if (!origin || ALLOWED_ORIGINS.has(origin)) return callback(null, true);

  callback(new Error("Not allowed by CORS"));
}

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
  };
}
