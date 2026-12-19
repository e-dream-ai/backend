import type { FindManyOptions, ObjectLiteral, Repository } from "typeorm";

/**
 * Finds a page of records and the total number of records that match.
 *
 * Use this instead of `repository.findAndCount` when the options have a
 * `select`: since TypeORM 1.0 that counts distinct combinations of all the
 * selected columns, so a record with several joined rows counts several times.
 */
export const findAndCountRecords = async <Entity extends ObjectLiteral>(
  repository: Repository<Entity>,
  options: FindManyOptions<Entity>,
): Promise<[Entity[], number]> => {
  const records = await repository.find(options);
  const count = await repository.count({
    where: options.where,
    withDeleted: options.withDeleted,
  });

  return [records, count];
};
