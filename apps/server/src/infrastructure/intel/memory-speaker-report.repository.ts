import { injectable } from "../../di/injectable";
import type { OwnerId } from "@yomawari/domain/shared-kernel/owner-id.value";
import type { SpeakerReportRepository } from "../../application/intel/speaker-report-repository.port";
import { CLEAR_WINDOW_MS } from "@yomawari/domain/intel/intel-continuation.service";
import type { PlacedReport } from "@yomawari/domain/intel/intel-report.value";

/** The most speakers remembered for one owner; the one longest silent goes first. */
export const SPEAKERS_PER_OWNER_MAX = 1000;

/**
 * Speakers' last reports, in memory only. Reports that no line can join any more are dropped when
 * the same owner puts the next one.
 */
@injectable()
export class MemorySpeakerReportRepository implements SpeakerReportRepository {
  private readonly owners = new Map<OwnerId, Map<string, PlacedReport>>();

  constructor(private readonly now: () => number = Date.now) {}

  get(ownerId: OwnerId, channel: string, speaker: string): Promise<PlacedReport | null> {
    return Promise.resolve(this.owners.get(ownerId)?.get(keyOf(channel, speaker)) ?? null);
  }

  put(ownerId: OwnerId, channel: string, speaker: string, report: PlacedReport): Promise<void> {
    let reports = this.owners.get(ownerId);
    if (reports === undefined)
      this.owners.set(ownerId, (reports = new Map<string, PlacedReport>()));
    const key = keyOf(channel, speaker);
    // Deleted first, so that the map stays in the order the speakers last reported.
    reports.delete(key);
    reports.set(key, report);
    for (const [oldest, { time }] of reports) {
      const expired = this.now() - time.getTime() > CLEAR_WINDOW_MS;
      if (!expired && reports.size <= SPEAKERS_PER_OWNER_MAX) break;
      reports.delete(oldest);
    }
    return Promise.resolve();
  }
}

function keyOf(channel: string, speaker: string): string {
  return JSON.stringify([channel.toLowerCase(), speaker]);
}
