import { createToken } from "../../di/token";
import type { OwnerId } from "@yomawari/domain/shared-kernel/owner-id.value";
import type { PlacedReport } from "@yomawari/domain/intel/intel-report.value";

/**
 * The last report of each speaker in each channel (without case) of an owner, to join the lines
 * that follow to it. The speaker is used as a key only and is not part of the report.
 */
export interface SpeakerReportRepository {
  get(ownerId: OwnerId, channel: string, speaker: string): Promise<PlacedReport | null>;
  put(ownerId: OwnerId, channel: string, speaker: string, report: PlacedReport): Promise<void>;
}

export const SPEAKER_REPORT_REPOSITORY_TOKEN = createToken<SpeakerReportRepository>(
  "intel.SpeakerReportRepository",
);
