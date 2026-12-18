import { describe, expect, it } from "vitest";
import type { KillmailParticipantInput } from "@yomawari/shared/domain/activity/killmail.entity";
import { estimateIntelHull } from "./intel-hull-evidence.usecase";
import type { PublishedKill } from "./system-kill-assembly.usecase";

const minute = 60_000;
const systemId = 30000142;
const otherSystem = 30000144;
const characterId = 90000001;
const seen = Date.parse("2026-12-18T12:00:00Z");
const sabre = 22456;
const rapier = 11963;
const capsule = 670;
const reportedHull = { shipTypeId: null, shipGroupId: null, shipName: null };
const target = { systemId, characterId, sightedAt: seen, reportedHull };
const names = { [sabre]: "Sabre", [rapier]: "Rapier" };

function participant(id: number | null, hull: number | null): KillmailParticipantInput {
  return {
    characterId: id,
    shipTypeId: hull,
    shipGroupId: null,
    corporationId: null,
    allianceId: null,
  };
}

function attack(
  id: number,
  ago: number,
  hull = sabre,
  extras: readonly KillmailParticipantInput[] = [],
): PublishedKill {
  return {
    id,
    sequence: id,
    systemId,
    occurredAt: new Date(seen - ago * minute).toISOString(),
    victim: participant(90000999, rapier),
    attackers: [participant(characterId, hull), ...extras],
    totalValue: 50,
  };
}

function loss(id: number, ago: number, hull: number): PublishedKill {
  return {
    ...attack(id, ago),
    victim: participant(characterId, hull),
    attackers: [participant(90000003, sabre)],
  };
}

const samples = (hulls: readonly number[], extras: readonly KillmailParticipantInput[] = []) =>
  hulls.map((hull, i) => attack(i + 1, i * 5 + 3, hull, extras));
const evaluate = (
  publications: readonly PublishedKill[],
  at: Parameters<typeof estimateIntelHull>[0] = target,
) => estimateIntelHull(at, { publications, names, usable: true });

describe("estimateIntelHull", () => {
  it("reports exact sole-attacker sample support, without counting losses or an allied participant's ship", () => {
    const observations = samples([sabre, sabre, rapier, sabre, sabre]);
    expect(evaluate([...observations, loss(99, 19, sabre)])).toEqual({
      shipTypeId: sabre,
      shipName: "Sabre",
      context: "single-attacker",
      matchingSamples: 4,
      samples: 5,
      percent: 80,
      windowMinutes: 60,
    });
  });

  it("keeps multi-attacker, sole-attacker and loss samples separate; unresolved extras are not solo", () => {
    const group = samples([sabre, sabre, sabre, rapier, sabre], [participant(90000003, rapier)]);
    expect(evaluate(group)).toMatchObject({
      context: "multi-attacker",
      shipTypeId: sabre,
      samples: 5,
      percent: 80,
    });
    expect(
      evaluate(samples([sabre, sabre, sabre, sabre, sabre], [participant(null, sabre)])),
    ).toBeNull();
    expect(
      evaluate([
        ...group.slice(0, 3),
        attack(10, 36),
        attack(11, 41),
        loss(20, 45, sabre),
        loss(21, 51, sabre),
      ]),
    ).toBeNull();
    expect(evaluate([...group, loss(20, 45, rapier)])).toBeNull();
  });

  it("never borrows recent other-system, other-character, future or out-of-window samples", () => {
    const enough = samples([sabre, sabre, sabre, sabre, sabre]);
    expect(evaluate(enough)).not.toBeNull();
    expect(
      evaluate(
        enough
          .slice(1)
          .concat(
            { ...attack(10, 33), systemId: otherSystem },
            { ...attack(11, 38), attackers: [participant(90000002, sabre)] },
            attack(12, 0),
            attack(13, -3),
            attack(14, 61),
            attack(15, 56, capsule),
          ),
      ),
    ).toBeNull();
    expect(evaluate(enough, { ...target, characterId: null })).toBeNull();
    expect(
      evaluate(enough, { ...target, reportedHull: { ...reportedHull, shipGroupId: 1 } }),
    ).toBeNull();
    expect(estimateIntelHull(target, { publications: enough, names, usable: false })).toBeNull();
    expect(estimateIntelHull(target, { publications: enough, names: {}, usable: true })).toBeNull();
  });

  it("dedupes overlapping archives and repeats within the same time bucket, and honors corrections", () => {
    const four = samples([sabre, sabre, sabre, sabre]);
    const [original] = four;
    if (!original) throw new Error("missing fixture kill");
    expect(evaluate([...four, original, attack(50, 3.2), attack(51, 3.4)])).toBeNull();
    const six = [...four, attack(52, 33), attack(53, 43, rapier)];
    expect(evaluate(six)).toMatchObject({
      shipTypeId: sabre,
      samples: 6,
      matchingSamples: 5,
      percent: 83,
    });
    expect(
      evaluate([
        ...six,
        { ...original, sequence: 10_000, attackers: [participant(characterId, rapier)] },
      ]),
    ).toBeNull();
    expect(evaluate([...four, attack(60, 35.5), attack(61, 36, rapier)])).toBeNull();
  });

  it("does not turn a mixed or tied sample into a current-hull fact", () => {
    expect(evaluate(samples([sabre, rapier, rapier, sabre, rapier, sabre]))).toBeNull();
    expect(
      evaluate([
        ...samples([sabre, sabre, sabre, sabre, sabre]),
        attack(98, 55, rapier, [participant(90000005, sabre)]),
      ]),
    ).toBeNull();
  });
});
