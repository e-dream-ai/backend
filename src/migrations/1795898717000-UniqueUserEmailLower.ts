import { MigrationInterface, QueryRunner } from "typeorm";

export class UniqueUserEmailLower1795898717000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_USER_EMAIL_LOWER" ON "user" (LOWER("email")) WHERE "deleted_at" IS NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "UQ_USER_EMAIL_LOWER"`);
  }
}
