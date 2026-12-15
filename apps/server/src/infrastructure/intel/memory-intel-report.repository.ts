import { injectable } from "../../di/injectable";
import type { OwnerId } from "@yomawari/domain/shared-kernel/owner-id.value";
import type { IntelReportRepository } from "../../application/intel/intel-report-repository.port";
import type { KeptReport } from "@yomawari/domain/intel/intel-board.service";

/** Owners' reports, in memory only: a restart forgets them. */
@injectable()
export class MemoryIntelReportRepository implements IntelReportRepository {
  private readonly owners = new Map<OwnerId, readonly KeptReport[]>();

  get(ownerId: OwnerId): Promise<readonly KeptReport[]> {
    return Promise.resolve(this.owners.get(ownerId) ?? []);
  }

  put(ownerId: OwnerId, reports: readonly KeptReport[]): Promise<void> {
    if (reports.length === 0) this.owners.delete(ownerId);
    else this.owners.set(ownerId, reports);
    return Promise.resolve();
  }
}
