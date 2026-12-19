import { describe, expect, it, vi } from "vitest";
import type { Repository } from "typeorm";
import type { Keyframe } from "../entities";
import { findAndCountRecords } from "../utils/find-and-count.util";

describe("findAndCountRecords", () => {
  it("counts matching records without the selected columns or the page", async () => {
    const find = vi.fn().mockResolvedValue([{ id: 1 }]);
    const count = vi.fn().mockResolvedValue(12);
    const options = {
      where: { name: "a" },
      select: { id: true, user: { id: true } },
      relations: { user: true },
      take: 1,
      skip: 3,
    };

    const result = await findAndCountRecords(
      { find, count } as unknown as Repository<Keyframe>,
      options,
    );

    expect(result).toEqual([[{ id: 1 }], 12]);
    expect(find).toHaveBeenCalledWith(options);
    expect(count).toHaveBeenCalledWith({ where: options.where });
  });
});
