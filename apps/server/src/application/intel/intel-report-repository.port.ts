import { createToken } from "../../di/token";
import type { OwnerId } from "@yomawari/domain/shared-kernel/owner-id.value";
import type { KeptReport } from "@yomawari/domain/intel/intel-board.service";

/** The reports each owner can be shown. Intel is kept in memory only (docs/domain/contexts.md). */
export interface IntelReportRepository {
  /** In the order they were added; empty for an owner without any. */
  get(ownerId: OwnerId): Promise<readonly KeptReport[]>;
  put(ownerId: OwnerId, reports: readonly KeptReport[]): Promise<void>;
}

export const INTEL_REPORT_REPOSITORY_TOKEN = createToken<IntelReportRepository>(
  "intel.IntelReportRepository",
);
