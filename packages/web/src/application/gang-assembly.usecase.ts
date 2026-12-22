import { classifyShipRole } from "@yomawari/shared/domain/activity/ship-role-classifier.service";
import { createKillmail } from "@yomawari/shared/domain/activity/killmail.entity";
import type { ContactList } from "@yomawari/shared/domain/diplomacy/contact-list.entity";
import {
  resolveRelation,
  type ViewerAffiliation,
} from "@yomawari/shared/domain/diplomacy/standing-resolver.service";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { detectGangsFromSources } from "@yomawari/shared/domain/threat/gang-from-sources.service";
import { DEFAULT_GANG_POLICY } from "@yomawari/shared/domain/threat/gang-policy.value";
import { gangConfidence } from "@yomawari/shared/domain/threat/gang.entity";
import type { IntelReportsResponse } from "@yomawari/shared/intel";
import type { GangsResponse } from "@yomawari/shared/threat";
import { newerPublishedKill, type PublishedKill } from "./system-kill-assembly.usecase";

export interface GangViewer {
  readonly characterId: number | undefined;
  readonly affiliation: ViewerAffiliation;
  readonly lists: readonly ContactList[];
  readonly personalized: boolean;
}

export interface AssembleGangsInput {
  readonly entries: readonly PublishedKill[];
  readonly intel: IntelReportsResponse | null;
  readonly systemNames: ReadonlyMap<number, string>;
  readonly observedAt: Date;
  readonly viewer: GangViewer;
}

/**
 * Selects the newest published copy of each kill and eligible personalized intel reports,
 * then detects active gangs for the browser using the same version rule as the map.
 */
export function assembleGangs({
  entries,
  intel,
  systemNames,
  observedAt,
  viewer,
}: AssembleGangsInput): GangsResponse {
  const byId = new Map<number, PublishedKill>();
  for (const entry of entries) {
    const previous = byId.get(entry.id);
    if (previous === undefined || newerPublishedKill(entry, previous)) byId.set(entry.id, entry);
  }
  const groups = new Map<number, number>();
  const kills = [...byId.values()].map((kill) => {
    for (const p of kill.attackers)
      if (p.shipTypeId !== null && p.shipGroupId !== null) groups.set(p.shipTypeId, p.shipGroupId);
    return createKillmail({ ...kill, occurredAt: new Date(kill.occurredAt) });
  });
  const reports = intel?.personalized && viewer.personalized ? intel.reports : [];
  const intelSightings = reports
    .filter((r) => r.status !== "clear" && r.pilots.length > 0)
    .map((r) => {
      for (const ship of r.ships)
        if (ship.shipGroupId !== null) groups.set(ship.shipTypeId, ship.shipGroupId);
      return {
        systemId: toSystemId(r.systemId),
        observedAt: new Date(r.reportedAt),
        pilots: r.pilots.map((p) => ({
          characterId: toCharacterId(p.characterId),
          corporationId: p.corporationId,
          allianceId: p.allianceId,
          oneWordName: !p.name.includes(" "),
        })),
        shipTypeIds: r.ships.flatMap((s) => Array<number>(s.count).fill(s.shipTypeId)),
        count: r.count,
      };
    });
  const role = (id: number) => {
    const group = groups.get(id);
    return group === undefined ? undefined : classifyShipRole(group);
  };
  const friend = (p: {
    characterId: number;
    corporationId: number | null;
    allianceId: number | null;
  }) =>
    p.characterId === viewer.characterId ||
    resolveRelation(viewer.affiliation, viewer.lists, p) === "friendly";
  const detected = detectGangsFromSources(
    kills,
    intelSightings,
    observedAt,
    DEFAULT_GANG_POLICY,
    role,
    friend,
  );
  const gangs = detected.gangs.map((g) => ({
    id: g.id,
    memberIds: g.members,
    memberCount: g.members.length,
    lastSystemId: g.lastSeen.systemId,
    lastSystemName: systemNames.get(g.lastSeen.systemId) ?? null,
    lastSeenAt: g.lastSeen.observedAt.toISOString(),
    lastSource: g.lastSeen.source,
    capabilities: g.capabilities,
    confidence: gangConfidence(g.lastSeen.observedAt, observedAt, DEFAULT_GANG_POLICY),
    sightings: g.sightings.map((s) => ({
      systemId: s.systemId,
      systemName: systemNames.get(s.systemId) ?? null,
      observedAt: s.observedAt.toISOString(),
      source: s.source,
    })),
  }));
  return { gangs, observedAt: observedAt.toISOString() };
}
