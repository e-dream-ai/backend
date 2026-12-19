import { MigrationInterface, QueryRunner } from "typeorm";

export class AddMediaSizeToDream1797715730634 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "dream" ADD COLUMN IF NOT EXISTS "processedMediaWidth" integer`,
    );
    await queryRunner.query(
      `ALTER TABLE "dream" ADD COLUMN IF NOT EXISTS "processedMediaHeight" integer`,
    );
  }

  public async down(): Promise<void> {}
}
