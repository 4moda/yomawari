import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { OwnerId } from "@yomawari/domain/shared-kernel/owner-id.value";
import { reportsSince } from "@yomawari/domain/intel/intel-board.service";
import type { PlacedReport, ReportedPilot } from "@yomawari/domain/intel/intel-report.value";
import { INTEL_DIRECTORY_TOKEN, type IntelDirectory } from "./intel-directory.port";
import {
  INTEL_FRIEND_SOURCE_TOKEN,
  type IntelFriendSource,
  type IntelViewer,
} from "./intel-friend-source.port";
import {
  INTEL_REPORT_REPOSITORY_TOKEN,
  type IntelReportRepository,
} from "./intel-report-repository.port";

/** One pilot of a report; a corporation or alliance is null when there is none or it is not known. */
export interface IntelPilot {
  readonly characterId: number;
  readonly name: string;
  readonly corporationId: number | null;
  readonly corporationName: string | null;
  readonly allianceId: number | null;
  readonly allianceName: string | null;
  /** The alliance's, else the corporation's; null while not known. */
  readonly ticker: string | null;
  readonly friendly: boolean;
}

/** The ships of one type in a report. */
export interface IntelShip {
  readonly shipTypeId: number;
  readonly shipGroupId: number | null;
  readonly shipName: string | null;
  readonly count: number;
}

export type ShownIntelReport = Omit<PlacedReport, "pilots" | "shipTypeIds"> & {
  readonly pilots: readonly IntelPilot[];
  readonly ships: readonly IntelShip[];
};

export interface IntelReportsResult {
  /** Newest first. */
  readonly reports: readonly ShownIntelReport[];
  /** False when friends may be missed: contacts or an affiliation could not be read. */
  readonly personalized: boolean;
  readonly observedAt: Date;
}

/**
 * The reports of an owner's own lines in the last `minutes`, with what their ids stand for and the
 * viewer's friends told apart. Who wrote a line is not part of them.
 */
@injectable()
export class GetIntelReportsUseCase {
  constructor(
    @inject(INTEL_REPORT_REPOSITORY_TOKEN) private readonly repository: IntelReportRepository,
    @inject(INTEL_DIRECTORY_TOKEN) private readonly directory: IntelDirectory,
    @inject(INTEL_FRIEND_SOURCE_TOKEN) private readonly friendSource: IntelFriendSource,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(
    ownerId: OwnerId,
    viewer: IntelViewer | null,
    minutes: number,
  ): Promise<IntelReportsResult> {
    const observedAt = this.now();
    const since = new Date(observedAt.getTime() - minutes * 60_000);
    const reports = reportsSince(await this.repository.get(ownerId), since)
      .map(({ report }) => report)
      .sort((a, b) => b.time.getTime() - a.time.getTime());

    const characterIds = [...new Set(reports.flatMap((r) => r.pilots.map(({ id }) => id)))];
    const shipTypeIds = [...new Set(reports.flatMap((report) => report.shipTypeIds))];
    const [affiliations, groups, friends] = await Promise.all([
      this.directory.affiliationsOf(characterIds),
      this.directory.resolveShipGroups(shipTypeIds),
      this.friendSource.friendsOf(viewer),
    ]);
    const names = await this.directory.resolveNames([
      ...shipTypeIds,
      ...[...affiliations.values()].flatMap(({ corporationId, allianceId }) =>
        allianceId === null ? [corporationId] : [corporationId, allianceId],
      ),
    ]);
    const nameOf = (id: number | null) => (id === null ? null : (names.get(id) ?? null));
    const tickers = this.directory.knownTickers(
      [...affiliations.values()].flatMap((a) => (a.allianceId === null ? [a.corporationId] : [])),
      [...affiliations.values()].flatMap((a) => (a.allianceId === null ? [] : [a.allianceId])),
    );

    const pilotOf = ({ id, name }: ReportedPilot): IntelPilot => {
      const affiliation = affiliations.get(id);
      const corporationId = affiliation?.corporationId ?? null;
      const allianceId = affiliation?.allianceId ?? null;
      return {
        characterId: id,
        name,
        corporationId,
        corporationName: nameOf(corporationId),
        allianceId,
        allianceName: nameOf(allianceId),
        ticker: tickers.get(allianceId ?? corporationId ?? 0) ?? null,
        friendly: friends.relationOf({ characterId: id, corporationId, allianceId }) === "friendly",
      };
    };
    const shipsOf = (typeIds: readonly number[]): IntelShip[] =>
      [...new Set(typeIds)].map((shipTypeId) => ({
        shipTypeId,
        shipGroupId: groups.get(shipTypeId) ?? null,
        shipName: nameOf(shipTypeId),
        count: typeIds.filter((id) => id === shipTypeId).length,
      }));

    return {
      reports: reports.map(({ pilots, shipTypeIds: typeIds, ...report }) => ({
        ...report,
        // A pilot written twice in a line is listed once.
        pilots: [...new Map(pilots.map((pilot) => [pilot.id, pilotOf(pilot)])).values()],
        ships: shipsOf(typeIds),
      })),
      personalized: friends.personalized && characterIds.every((id) => affiliations.has(id)),
      observedAt,
    };
  }
}

export const GET_INTEL_REPORTS_USECASE_TOKEN = createToken<GetIntelReportsUseCase>(
  "intel.GetIntelReportsUseCase",
);
