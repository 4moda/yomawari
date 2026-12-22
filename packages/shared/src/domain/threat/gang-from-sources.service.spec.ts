import { expect, it } from "vitest";
import { toCharacterId } from "../shared-kernel/character-id.value";
import { toSystemId } from "../shared-kernel/system-id.value";
import { detectGangs } from "./gang-detector.service";
import { detectGangsFromSources } from "./gang-from-sources.service";
import { DEFAULT_GANG_POLICY } from "./gang-policy.value";
import { observationOfIntel } from "./intel-observation.service";
import { observationOfKill } from "./kill-observation.service";

it("matches the server calculation for kills and one-word intel names", () => {
  const observedAt = new Date("2026-12-08T12:00:00Z");
  const systemId = toSystemId(30000142);
  const player = (id: number) => ({
    characterId: toCharacterId(id),
    corporationId: 42,
    allianceId: null,
  });
  const kills = [
    {
      systemId,
      occurredAt: observedAt,
      attackers: [1, 2, 3].map((id) => ({ ...player(id), shipTypeId: null })),
    },
  ];
  const intel = [
    {
      systemId,
      observedAt,
      pilots: [
        { ...player(1), oneWordName: true },
        { ...player(4), oneWordName: true },
      ],
      shipTypeIds: [],
      count: null,
    },
  ];
  const roleOf = () => undefined;
  const isFriend = () => false;
  const fromKills = kills.map((kill) => observationOfKill(kill, roleOf, isFriend));
  const members = new Set(
    detectGangs(fromKills, observedAt, DEFAULT_GANG_POLICY).gangs.flatMap((gang) => gang.members),
  );
  const oldResult = detectGangs(
    [
      ...fromKills,
      ...intel.map((item) => observationOfIntel(item, roleOf, isFriend, (id) => members.has(id))),
    ],
    observedAt,
    DEFAULT_GANG_POLICY,
  );
  expect(
    detectGangsFromSources(kills, intel, observedAt, DEFAULT_GANG_POLICY, roleOf, isFriend),
  ).toEqual(oldResult);
});

it("excludes friendly pilots from both kills and intel", () => {
  const observedAt = new Date("2026-12-08T12:00:00Z");
  const systemId = toSystemId(30000142);
  const player = (id: number) => ({
    characterId: toCharacterId(id),
    corporationId: id === 4 ? 98_000_001 : 42,
    allianceId: null,
  });
  const kills = [
    {
      systemId,
      occurredAt: new Date("2026-12-08T11:55:00Z"),
      attackers: [1, 2, 3, 4].map((id) => ({ ...player(id), shipTypeId: null })),
    },
  ];
  const intel = [
    {
      systemId,
      observedAt,
      pilots: [1, 2, 3, 4].map((id) => ({ ...player(id), oneWordName: false })),
      shipTypeIds: [],
      count: null,
    },
  ];
  const result = detectGangsFromSources(
    kills,
    intel,
    observedAt,
    DEFAULT_GANG_POLICY,
    () => undefined,
    (p) => p.corporationId === 98_000_001,
  );
  expect(result.gangs).toMatchObject([{ members: [1, 2, 3], lastSeen: { source: "intel" } }]);
});
