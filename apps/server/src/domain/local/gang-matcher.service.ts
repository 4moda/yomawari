import type { CharacterId } from "../../shared-kernel/character-id.value";
import type { LocalGangMatch, LocalPilotAssessment } from "./local-assessment.value";

/** An active gang to look for in Local. */
export interface LocalActiveGang extends Omit<LocalGangMatch, "gangId" | "matchedNames"> {
  readonly id: string;
  readonly members: readonly CharacterId[];
}

/** The gangs with a member among the non-friendly pilots, with those pilots' names sorted. */
export function matchActiveGangs(
  pilots: readonly LocalPilotAssessment[],
  activeGangs: readonly LocalActiveGang[],
): LocalGangMatch[] {
  if (activeGangs.length === 0) return [];
  const nonFriendlyById = new Map<CharacterId, string>();
  for (const pilot of pilots) {
    if (pilot.relation !== "friendly" && pilot.characterId !== null) {
      nonFriendlyById.set(pilot.characterId, pilot.name);
    }
  }
  if (nonFriendlyById.size === 0) return [];

  const matches: LocalGangMatch[] = [];
  for (const gang of activeGangs) {
    const matchedNames: string[] = [];
    for (const memberId of gang.members) {
      const name = nonFriendlyById.get(memberId);
      if (name !== undefined) matchedNames.push(name);
    }
    if (matchedNames.length === 0) continue;
    matchedNames.sort();
    matches.push({
      gangId: gang.id,
      memberCount: gang.memberCount,
      matchedNames,
      lastSystemId: gang.lastSystemId,
      lastSystemName: gang.lastSystemName,
      lastSeenAt: gang.lastSeenAt,
      lastSource: gang.lastSource,
      capabilities: gang.capabilities,
      confidence: gang.confidence,
    });
  }
  return matches;
}
