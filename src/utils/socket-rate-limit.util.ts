import { APP_LOGGER } from "shared/logger";
import { createIntervalGate } from "utils/interval-gate.util";

const SOCKET_EVENT_RATE_PER_SECOND = 10;
const SOCKET_EVENT_BURST = 30;
const DROP_LOG_INTERVAL_MS = 60_000;
const MAX_LOGGED_EVENT_NAME_LENGTH = 64;

export const createSocketEventLimiter = (source: string) => {
  const isDropLogDue = createIntervalGate(DROP_LOG_INTERVAL_MS, {
    leading: true,
  });
  let tokens = SOCKET_EVENT_BURST;
  let refilledAt = Date.now();
  let dropped = 0;

  return (event: unknown): boolean => {
    const now = Date.now();
    const elapsedSeconds = Math.max(0, now - refilledAt) / 1000;
    tokens = Math.min(
      SOCKET_EVENT_BURST,
      tokens + elapsedSeconds * SOCKET_EVENT_RATE_PER_SECOND,
    );
    refilledAt = now;

    if (tokens >= 1) {
      tokens -= 1;
      return true;
    }

    dropped += 1;
    if (isDropLogDue()) {
      const eventName = String(event).slice(0, MAX_LOGGED_EVENT_NAME_LENGTH);
      APP_LOGGER.warn(
        `Socket event rate limit exceeded (${source}): dropped ${dropped} event(s) above ${SOCKET_EVENT_RATE_PER_SECOND}/s, latest "${eventName}"`,
      );
      dropped = 0;
    }
    return false;
  };
};
