import { MigrationInterface, QueryRunner } from "typeorm";

export class AddNativeReportType1741218414601 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `INSERT INTO "report_type" ("description") VALUES ('Native')`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE "report_type" SET "deleted_at" = now(), "updated_at" = now() WHERE "description" = 'Native' AND "deleted_at" IS NULL`,
    );
  }
}
