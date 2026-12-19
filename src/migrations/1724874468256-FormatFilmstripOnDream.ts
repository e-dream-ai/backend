import { MigrationInterface, QueryRunner } from "typeorm";

type Frame = { frameNumber: number | null; url: string };

type DreamFilmstrip = { id: number; filmstrip: (string | Frame)[] };

const findFilmstrips = (queryRunner: QueryRunner): Promise<DreamFilmstrip[]> =>
  queryRunner.query(
    `SELECT "id", "filmstrip" FROM "dream" WHERE json_typeof("filmstrip") = 'array'`,
  );

const saveFilmstrip = (
  queryRunner: QueryRunner,
  id: number,
  filmstrip: (string | Frame)[],
): Promise<unknown> =>
  queryRunner.query(`UPDATE "dream" SET "filmstrip" = $1 WHERE "id" = $2`, [
    JSON.stringify(filmstrip),
    id,
  ]);

const toFrame = (frame: string | Frame): Frame => {
  if (typeof frame !== "string") return frame;

  const match = frame.match(/frame-(\d+)\.jpg/);

  return { frameNumber: match ? parseInt(match[1]) : null, url: frame };
};

const toUrl = (frame: string | Frame): string =>
  typeof frame === "string" ? frame : frame.url;

export class FormatFilmstripOnDream1724874468256 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const { id, filmstrip } of await findFilmstrips(queryRunner)) {
      await saveFilmstrip(queryRunner, id, filmstrip.map(toFrame));
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const { id, filmstrip } of await findFilmstrips(queryRunner)) {
      await saveFilmstrip(queryRunner, id, filmstrip.map(toUrl));
    }
  }
}
