const LOCAL_HOSTS = ["localhost", "127.0.0.1", "::1"];
const TEST_DATABASE = "testdb";

/**
 * These tests write to the database, and the normal `.env` points at the
 * shared staging one, so only a local test database is accepted.
 */
export const assertTestDatabase = (options: {
  host?: unknown;
  database?: unknown;
}): void => {
  const { host, database } = options;
  if (!LOCAL_HOSTS.includes(String(host)) || database !== TEST_DATABASE) {
    throw new Error(
      `Integration tests only run on a local "${TEST_DATABASE}" database, not "${database}" on "${host}". Unset the TYPEORM_* variables of your shell.`,
    );
  }
};
