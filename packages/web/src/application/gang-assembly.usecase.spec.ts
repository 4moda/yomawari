import { createContactList } from "@yomawari/shared/domain/diplomacy/contact-list.entity";
import type { IntelReportDto, IntelReportsResponse } from "@yomawari/shared/intel";
import { describe, expect, it } from "vitest";
import { assembleGangs, type GangViewer } from "./gang-assembly.usecase";
import { assembleRecentKillsDto } from "./recent-kill-assembly.usecase";
import type { PublishedKill } from "./system-kill-assembly.usecase";

const OBSERVED_AT = new Date("2026-12-09T10:00:00.000Z");
const SYSTEM_NAMES = new Map([[300, "Example"]]);

const neutralViewer: GangViewer = {
  characterId: undefined,
  affiliation: { corporationId: null, allianceId: null },
  lists: [],
  personalized: false,
};

const participant = (
  characterId: number,
  corporationId = 100,
  allianceId: number | null = null,
) => ({
  characterId,
  corporationId,
  allianceId,
  shipTypeId: 42,
  shipGroupId: 541,
});

const pilot = (
  characterId: number,
  corporationId = 100,
  name = `Pilot ${String(characterId)}`,
) => ({
  characterId,
  name,
  corporationId,
  corporationName: null,
  allianceId: null,
  allianceName: null,
  ticker: null,
  friendly: false,
});

const intelReport = (overrides: Partial<IntelReportDto> = {}): IntelReportDto => ({
  systemId: 300,
  gateSystemId: null,
  reportedAt: "2026-12-09T09:50:00.000Z",
  status: "sighting",
  pilots: [pilot(1), pilot(2), pilot(3)],
  ships: [],
  count: null,
  notes: [],
  ...overrides,
});

const intelResponse = (reports: IntelReportDto[], personalized = true): IntelReportsResponse => ({
  observedAt: OBSERVED_AT.toISOString(),
  personalized,
  reports,
});

describe("assembleGangs", () => {
  it("selects the newer cursor when cursor and sequence disagree, matching map assembly", () => {
    const olderByCursor: PublishedKill = {
      id: 1,
      sequence: 50_000,
      cursor: 100,
      systemId: 300,
      occurredAt: "2026-12-09T09:30:00.000Z",
      totalValue: 1,
      victim: participant(99),
      attackers: [participant(1), participant(2), participant(3)],
    };
    const newerByCursor: PublishedKill = {
      ...olderByCursor,
      sequence: 10,
      cursor: 101,
      totalValue: 2,
      attackers: [participant(11), participant(12), participant(13)],
    };

    const gangResult = assembleGangs({
      entries: [olderByCursor, newerByCursor],
      intel: null,
      systemNames: SYSTEM_NAMES,
      observedAt: OBSERVED_AT,
      viewer: neutralViewer,
    });
    const mapResult = assembleRecentKillsDto(
      [olderByCursor, newerByCursor],
      {},
      {},
      new Date("2026-12-09T09:00:00.000Z"),
      {
        characterId: null,
        relationOf: () => "neutral",
        bandOf: () => "neutral",
      },
    );

    expect(mapResult.records).toHaveLength(1);
    expect(mapResult.records[0]?.attackerIdentity).toBe("11,12,13");
    expect(gangResult.gangs).toMatchObject([
      { memberIds: [11, 12, 13], lastSystemName: "Example" },
    ]);
  });

  it("falls back to publishedAt and sequence for legacy v1 rows without cursor", () => {
    const legacyOld: PublishedKill = {
      id: 1,
      sequence: 1,
      systemId: 300,
      occurredAt: "2026-12-09T09:30:00.000Z",
      totalValue: 1,
      victim: participant(99),
      attackers: [participant(1), participant(2), participant(3)],
    };
    const legacyNew: PublishedKill = {
      ...legacyOld,
      sequence: 2,
      totalValue: 2,
      attackers: [participant(4), participant(5), participant(6)],
    };
    expect(
      assembleGangs({
        entries: [legacyNew, legacyOld],
        intel: null,
        systemNames: SYSTEM_NAMES,
        observedAt: OBSERVED_AT,
        viewer: neutralViewer,
      }).gangs,
    ).toMatchObject([{ memberIds: [4, 5, 6] }]);

    const withPublishedOld: PublishedKill = {
      ...legacyOld,
      sequence: 500,
      publishedAt: "2026-12-09T09:30:00.000Z",
    };
    const withPublishedNew: PublishedKill = {
      ...legacyNew,
      sequence: 1,
      publishedAt: "2026-12-09T09:31:00.000Z",
    };
    const mapResult = assembleRecentKillsDto(
      [withPublishedOld, withPublishedNew],
      {},
      {},
      new Date("2026-12-09T09:00:00.000Z"),
      {
        characterId: null,
        relationOf: () => "neutral",
        bandOf: () => "neutral",
      },
    );
    expect(mapResult.records[0]?.attackerIdentity).toBe("4,5,6");
    expect(
      assembleGangs({
        entries: [withPublishedOld, withPublishedNew],
        intel: null,
        systemNames: SYSTEM_NAMES,
        observedAt: OBSERVED_AT,
        viewer: neutralViewer,
      }).gangs,
    ).toMatchObject([{ memberIds: [4, 5, 6] }]);
  });

  it("ignores intel when viewer or intel is not personalized (missing contacts)", () => {
    const intel = intelResponse([intelReport()], true);
    expect(
      assembleGangs({
        entries: [],
        intel,
        systemNames: SYSTEM_NAMES,
        observedAt: OBSERVED_AT,
        viewer: { ...neutralViewer, characterId: 9999, personalized: false },
      }).gangs,
    ).toEqual([]);

    expect(
      assembleGangs({
        entries: [],
        intel: intelResponse([intelReport()], false),
        systemNames: SYSTEM_NAMES,
        observedAt: OBSERVED_AT,
        viewer: { ...neutralViewer, characterId: 9999, personalized: true },
      }).gangs,
    ).toEqual([]);
  });

  it("excludes self, friendly corporation/alliance, and friendly contacts without HTTP", () => {
    const viewer: GangViewer = {
      characterId: 9999,
      affiliation: { corporationId: 98_000_001, allianceId: 77_000 },
      lists: [
        createContactList("character", [{ targetKind: "character", targetId: 8888, standing: 5 }]),
      ],
      personalized: true,
    };
    const result = assembleGangs({
      entries: [
        {
          id: 1,
          sequence: 1,
          systemId: 300,
          occurredAt: "2026-12-09T09:30:00.000Z",
          totalValue: 1,
          victim: participant(500),
          attackers: [
            participant(1, 100),
            participant(2, 100),
            participant(3, 100),
            participant(9999, 100),
            participant(4, 98_000_001),
            participant(5, 200, 77_000),
            participant(8888, 300),
          ],
        },
      ],
      intel: intelResponse([
        intelReport({
          pilots: [
            pilot(1, 100),
            pilot(2, 100),
            pilot(3, 100),
            pilot(9999, 100),
            pilot(4, 98_000_001),
            pilot(8888, 300),
          ],
        }),
      ]),
      systemNames: SYSTEM_NAMES,
      observedAt: OBSERVED_AT,
      viewer,
    });
    expect(result.gangs).toMatchObject([{ memberIds: [1, 2, 3], lastSource: "intel" }]);
  });

  it("skips clear intel reports and reports without pilots", () => {
    const result = assembleGangs({
      entries: [],
      intel: intelResponse([
        intelReport({ status: "clear", pilots: [pilot(1), pilot(2), pilot(3)] }),
        intelReport({ status: "sighting", pilots: [] }),
        intelReport({
          status: "sighting",
          pilots: [pilot(10), pilot(11), pilot(12)],
          ships: [{ shipTypeId: 42, shipName: "Sabre", shipGroupId: 541, count: 1 }],
        }),
      ]),
      systemNames: new Map(),
      observedAt: OBSERVED_AT,
      viewer: { ...neutralViewer, characterId: 9999, personalized: true },
    });
    expect(result.gangs).toMatchObject([
      {
        memberIds: [10, 11, 12],
        lastSystemName: null,
        capabilities: ["interdictor"],
        sightings: [{ systemId: 300, systemName: null, source: "intel" }],
      },
    ]);
  });
});
