import {
  createLocalAssessment,
  type LocalAssessment,
  type LocalGangMatch,
  type LocalPilotAssessment,
  type LocalVerdict,
  type LocalVerdictReason,
} from "./local-assessment.value";

/** Options for `analyzeLocalPilots`. */
export interface AnalyzeLocalOptions {
  readonly personalized: boolean;
  readonly analyzedAt: Date;
  readonly gangs?: readonly LocalGangMatch[];
}

/**
 * Evaluates a set of assessed pilots and matched active gangs into an overall `LocalAssessment`
 * (domain service `LocalAnalyzer` in docs/domain/contexts.md):
 * - `leave` if any pilot is `hostile`, any non-friendly pilot is classified as `hunter`, OR any
 *   matched active gang is present
 * - `caution` otherwise if any non-friendly pilot is classified as `unknown`
 * - `safe` otherwise (all pilots are `friendly` or `prey`, or the list is empty)
 * Pilots are sorted from highest to lowest risk, then by name ascending.
 */
export function analyzeLocalPilots(
  pilots: readonly LocalPilotAssessment[],
  options: AnalyzeLocalOptions,
): LocalAssessment {
  const matchedGangs = options.gangs ?? [];
  const hasHostile = pilots.some((pilot) => pilot.relation === "hostile");
  const hasHunter = pilots.some(
    (pilot) => pilot.relation !== "friendly" && pilot.classification === "hunter",
  );
  const hasGangMember = matchedGangs.length > 0;
  const hasUnknown = pilots.some(
    (pilot) => pilot.relation !== "friendly" && pilot.classification === "unknown",
  );

  let verdict: LocalVerdict;
  const reasons: LocalVerdictReason[] = [];

  if (hasHostile || hasHunter || hasGangMember) {
    verdict = "leave";
    if (hasHostile) reasons.push("hostilePresent");
    if (hasHunter) reasons.push("hunterPresent");
    if (hasGangMember) reasons.push("gangMemberPresent");
  } else if (hasUnknown) {
    verdict = "caution";
    reasons.push("unknownPilotPresent");
  } else {
    verdict = "safe";
  }

  const sorted = [...pilots].sort((a, b) => {
    const tierDiff = riskTierOf(a) - riskTierOf(b);
    if (tierDiff !== 0) return tierDiff;
    const lowerDiff = compareCodeUnits(a.name.toLowerCase(), b.name.toLowerCase());
    if (lowerDiff !== 0) return lowerDiff;
    return compareCodeUnits(a.name, b.name);
  });

  const sortedGangs = [...matchedGangs].sort((a, b) => {
    const timeDiff = b.lastSeenAt.getTime() - a.lastSeenAt.getTime();
    if (timeDiff !== 0) return timeDiff;
    const sizeDiff = b.memberCount - a.memberCount;
    if (sizeDiff !== 0) return sizeDiff;
    return compareCodeUnits(a.gangId, b.gangId);
  });

  return createLocalAssessment({
    verdict,
    reasons,
    pilots: sorted,
    gangs: sortedGangs,
    personalized: options.personalized,
    analyzedAt: options.analyzedAt,
  });
}

function riskTierOf(pilot: LocalPilotAssessment): number {
  if (pilot.relation === "hostile") return 0;
  if (pilot.relation === "friendly") return 4;
  switch (pilot.classification) {
    case "hunter":
      return 1;
    case "unknown":
      return 2;
    case "prey":
      return 3;
  }
}

function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
