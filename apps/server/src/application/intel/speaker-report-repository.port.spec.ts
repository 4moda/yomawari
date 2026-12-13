import { describe, expectTypeOf, it } from "vitest";
import type { OwnerId } from "../../shared-kernel/owner-id.value";
import type { PlacedReport } from "../../domain/intel/intel-report.value";
import type { SpeakerReportRepository } from "./speaker-report-repository.port";

describe("SpeakerReportRepository", () => {
  it("gets and puts by owner, channel and speaker", () => {
    expectTypeOf<SpeakerReportRepository["get"]>().toEqualTypeOf<
      (ownerId: OwnerId, channel: string, speaker: string) => Promise<PlacedReport | null>
    >();
    expectTypeOf<SpeakerReportRepository["put"]>().toEqualTypeOf<
      (ownerId: OwnerId, channel: string, speaker: string, report: PlacedReport) => Promise<void>
    >();
  });
});
