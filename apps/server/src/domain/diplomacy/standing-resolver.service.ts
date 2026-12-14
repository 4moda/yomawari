import { standingOf, type ContactList, type ContactTargetKind } from "./contact-list.entity";
import type { Sovereignty } from "./sovereignty.entity";
import {
  bandOfStanding,
  relationOfBand,
  type Relation,
  type StandingBand,
  type Standing,
  type StandingSource,
} from "./standing.value";

/** The corporation and alliance of the viewer (`null` when they have none). */
export interface ViewerAffiliation {
  readonly corporationId: number | null;
  readonly allianceId: number | null;
}

/** The entities that identify a target; a missing or `null` id is skipped. */
export interface StandingTarget {
  readonly characterId?: number | null;
  readonly corporationId?: number | null;
  readonly allianceId?: number | null;
}

/** Player corporations have ids from here; the ones below are NPC corporations. */
const PLAYER_CORPORATION_FROM = 98_000_000;

/** The order in which the sources are asked: personal contacts win over corporation over alliance. */
const SOURCE_ORDER: readonly StandingSource[] = ["character", "corporation", "alliance"];

/** The order in which the entities of a target are looked up. */
const TARGET_ORDER: readonly ContactTargetKind[] = ["character", "corporation", "alliance"];

/**
 * The relation of the viewer to a target (StandingResolver in docs/domain/contexts.md):
 * - the viewer's own player corporation or alliance is always friendly; an NPC corporation is
 *   not, as anyone can be in it
 * - otherwise the target's character, then corporation, then alliance is looked up; the first
 *   entity found in any list decides, and within one entity the character list wins over the
 *   corporation list over the alliance list (the order of `contacts` does not matter)
 * - neutral when nothing is found
 */
export function resolveRelation(
  viewer: ViewerAffiliation,
  contacts: readonly ContactList[],
  target: StandingTarget,
): Relation {
  return relationOfBand(resolveStandingBand(viewer, contacts, target));
}

/** The same resolution, keeping the two hostile standings apart (`StandingBand`). */
export function resolveStandingBand(
  viewer: ViewerAffiliation,
  contacts: readonly ContactList[],
  target: StandingTarget,
): StandingBand {
  const corporationId = viewer.corporationId ?? 0;
  if (corporationId >= PLAYER_CORPORATION_FROM && target.corporationId === corporationId) {
    return "friendly";
  }
  if (isOwn(viewer.allianceId, target.allianceId)) return "friendly";

  for (const kind of TARGET_ORDER) {
    const id = targetIdOf(target, kind);
    if (id === undefined || id === null) continue;
    const standing = standingFromSources(contacts, kind, id);
    if (standing !== null) return bandOfStanding(standing);
  }
  return "neutral";
}

/**
 * The relation of the viewer to the holder of a system. The holder's corporation and alliance are
 * resolved like any target; the faction is not used, so a system held only by an NPC faction is
 * neutral.
 */
export function resolveSovereigntyRelation(
  viewer: ViewerAffiliation,
  contacts: readonly ContactList[],
  sovereignty: Sovereignty,
): Relation {
  return resolveRelation(viewer, contacts, {
    corporationId: sovereignty.corporationId,
    allianceId: sovereignty.allianceId,
  });
}

function targetIdOf(target: StandingTarget, kind: ContactTargetKind): number | null | undefined {
  switch (kind) {
    case "character":
      return target.characterId;
    case "corporation":
      return target.corporationId;
    case "alliance":
      return target.allianceId;
  }
}

function isOwn(own: number | null, target: number | null | undefined): boolean {
  return own !== null && target !== undefined && target === own;
}

function standingFromSources(
  contacts: readonly ContactList[],
  kind: ContactTargetKind,
  id: number,
): Standing | null {
  for (const source of SOURCE_ORDER) {
    for (const list of contacts) {
      if (list.source !== source) continue;
      const standing = standingOf(list, kind, id);
      if (standing !== null) return standing;
    }
  }
  return null;
}
