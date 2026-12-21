import { User } from "entities";
import { APP_LOGGER } from "shared/logger";
import { setUserLastClientPingAt } from "utils/user.util";

/**
 * last_client_ping_at only needs minute resolution, but a client may ping
 * many times a second (a client bug once sent ~100/s). Every write locks the
 * same user row, so unthrottled pings queue on that lock, hold every pool
 * connection and starve all other requests. Write at most once per interval
 * per user, never more than one at a time, and sooner only when the client
 * version changes.
 */
export const CLIENT_PING_WRITE_INTERVAL_MS = 60_000;
const MAX_TRACKED_USERS = 50_000;

type PingWrite = {
  at: number;
  version: string | null | undefined;
  inFlight: boolean;
};

const lastWriteByUser = new Map<number, PingWrite>();

const pruneStaleEntries = (now: number) => {
  if (lastWriteByUser.size < MAX_TRACKED_USERS) return;
  for (const [userId, entry] of lastWriteByUser) {
    if (!entry.inFlight && now - entry.at >= CLIENT_PING_WRITE_INTERVAL_MS) {
      lastWriteByUser.delete(userId);
    }
  }
};

/**
 * Records a client ping in the database unless one was written for this user
 * within CLIENT_PING_WRITE_INTERVAL_MS (with the same client version) or a
 * write is still in flight. Never throws.
 *
 * @returns true if a write was attempted
 */
export const recordClientPing = async (
  user: User,
  clientVersion?: string | null,
  now: number = Date.now(),
): Promise<boolean> => {
  const previous = lastWriteByUser.get(user.id);
  if (previous) {
    if (previous.inFlight) return false;
    const versionUnchanged =
      clientVersion === undefined || clientVersion === previous.version;
    if (versionUnchanged && now - previous.at < CLIENT_PING_WRITE_INTERVAL_MS) {
      return false;
    }
  }

  pruneStaleEntries(now);
  const entry: PingWrite = {
    at: now,
    version: clientVersion ?? previous?.version,
    inFlight: true,
  };
  lastWriteByUser.set(user.id, entry);

  try {
    await setUserLastClientPingAt(user, clientVersion);
  } catch (error) {
    // Keep entry.at: a failed write also waits for the next interval, so a
    // struggling database isn't retried on every ping.
    APP_LOGGER.error(
      { err: error },
      `Could not save last client ping for user ${user.id}`,
    );
  } finally {
    entry.inFlight = false;
  }
  return true;
};

/** For tests. */
export const resetClientPingWrites = () => lastWriteByUser.clear();
