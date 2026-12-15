import { describe, expectTypeOf, it } from "vitest";
import type { OwnerId } from "@yomawari/domain/shared-kernel/owner-id.value";
import type { KeptReport } from "@yomawari/domain/intel/intel-board.service";
import type { IntelReportRepository } from "./intel-report-repository.port";

describe("IntelReportRepository", () => {
  it("gets and puts an owner's reports", () => {
    expectTypeOf<IntelReportRepository["get"]>().toEqualTypeOf<
      (ownerId: OwnerId) => Promise<readonly KeptReport[]>
    >();
    expectTypeOf<IntelReportRepository["put"]>().toEqualTypeOf<
      (ownerId: OwnerId, reports: readonly KeptReport[]) => Promise<void>
    >();
  });
});
