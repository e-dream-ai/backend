import "../test-env";
import { readdirSync } from "fs";
import path from "path";
import { DataSource } from "typeorm";
import type { DataSourceOptions, MigrationInterface } from "typeorm";
import { assertTestDatabase } from "./test-database";

const loadMigrations = async () => {
  const directory = path.join(__dirname, "..", "..", "migrations");
  const files = readdirSync(directory).filter((file) => file.endsWith(".ts"));
  const modules = await Promise.all(
    files.map(
      (file): Promise<Record<string, new () => MigrationInterface>> =>
        import(path.join(directory, file)),
    ),
  );
  return modules.flatMap((module) => Object.values(module));
};

export default async function migrateTestDatabase(): Promise<void> {
  const { default: appDataSource } = await import("database/app-data-source");
  assertTestDatabase(appDataSource.options);

  const source = new DataSource({
    ...appDataSource.options,
    entities: Object.values(await import("entities")),
    migrations: await loadMigrations(),
  } as DataSourceOptions);
  try {
    await source.initialize();
  } catch (cause) {
    throw new Error(
      "Could not open the test database. See the Integration tests section of README.md to start one.",
      { cause },
    );
  }

  try {
    await source.runMigrations();
  } finally {
    await source.destroy();
  }
}
