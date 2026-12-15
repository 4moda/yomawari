import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import type { OwnerId } from "@yomawari/domain/shared-kernel/owner-id.value";
import type { SystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import { REPORT_KEPT_MS, reportsSince } from "@yomawari/domain/intel/intel-board.service";
import { INTEL_DIRECTORY_TOKEN, type IntelDirectory } from "./intel-directory.port";
import {
  INTEL_REPORT_REPOSITORY_TOKEN,
  type IntelReportRepository,
} from "./intel-report-repository.port";

/** Who a report saw where. Without the speaker and the text, which are not kept. */
export interface IntelSighting {
  readonly systemId: SystemId;
  readonly observedAt: Date;
  /**
   * Each once; corporation and alliance are null when the corporation could not be read. A name of
   * one word may be an everyday word that was taken for a character.
   */
  readonly pilots: readonly {
    readonly characterId: CharacterId;
    readonly corporationId: number | null;
    readonly allianceId: number | null;
    readonly oneWordName: boolean;
  }[];
  readonly shipTypeIds: readonly number[];
  readonly count: number | null;
}

/**
 * The sightings of named pilots in an owner's own reports that are still kept, for other contexts
 * (Threat). A "clr" is not a sighting, and what it cleared is no longer kept.
 */
@injectable()
export class GetIntelSightingsUseCase {
  constructor(
    @inject(INTEL_REPORT_REPOSITORY_TOKEN) private readonly repository: IntelReportRepository,
    @inject(INTEL_DIRECTORY_TOKEN) private readonly directory: IntelDirectory,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(ownerId: OwnerId): Promise<IntelSighting[]> {
    const since = new Date(this.now().getTime() - REPORT_KEPT_MS);
    const reports = reportsSince(await this.repository.get(ownerId), since)
      .map(({ report }) => report)
      .filter((report) => report.status !== "clear" && report.pilots.length > 0);
    const affiliations = await this.directory.affiliationsOf([
      ...new Set(reports.flatMap((report) => report.pilots.map(({ id }) => id))),
    ]);
    return reports.map((report) => ({
      systemId: report.systemId,
      observedAt: report.time,
      pilots: [...new Map(report.pilots.map(({ id, name }) => [id, name]))].map(
        ([characterId, name]) => ({
          characterId,
          corporationId: affiliations.get(characterId)?.corporationId ?? null,
          allianceId: affiliations.get(characterId)?.allianceId ?? null,
          oneWordName: !name.includes(" "),
        }),
      ),
      shipTypeIds: report.shipTypeIds,
      count: report.count,
    }));
  }
}

export const GET_INTEL_SIGHTINGS_USECASE_TOKEN = createToken<GetIntelSightingsUseCase>(
  "intel.GetIntelSightingsUseCase",
);
