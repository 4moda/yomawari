import { detectGangs, type GangDetectionResult } from "./gang-detector.service";
import type { GangPolicy } from "./gang-policy.value";
import { observationOfIntel, type GangIntel } from "./intel-observation.service";
import { observationOfKill, type GangKill, type IsFriend } from "./kill-observation.service";

/** Detect gangs from the same kill and intel inputs on server or browser. */
export function detectGangsFromSources(
  kills: readonly GangKill[],
  intel: readonly GangIntel[],
  observedAt: Date,
  policy: GangPolicy,
  roleOf: (shipTypeId: number) => string | undefined,
  isFriend: IsFriend,
): GangDetectionResult {
  const fromKills = kills.map((kill) => observationOfKill(kill, roleOf, isFriend));
  const killGangMembers = new Set(
    detectGangs(fromKills, observedAt, policy).gangs.flatMap((gang) => gang.members),
  );
  return detectGangs(
    [
      ...fromKills,
      ...intel.map((sighting) =>
        observationOfIntel(sighting, roleOf, isFriend, (id) => killGangMembers.has(id)),
      ),
    ],
    observedAt,
    policy,
  );
}
