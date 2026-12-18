import { classifyShipRole } from "@yomawari/shared/domain/activity/ship-role-classifier.service";
import { createKillmail } from "@yomawari/shared/domain/activity/killmail.entity";
import { resolveRelation } from "@yomawari/shared/domain/diplomacy/standing-resolver.service";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { detectGangsFromSources } from "@yomawari/shared/domain/threat/gang-from-sources.service";
import { DEFAULT_GANG_POLICY } from "@yomawari/shared/domain/threat/gang-policy.value";
import { gangConfidence } from "@yomawari/shared/domain/threat/gang.entity";
import type { GangsResponse } from "@yomawari/shared/threat";
import type { IntelApi } from "../application/intel-api.port";
import type { ApiResult } from "../application/map-api.port";
import type { ThreatApi } from "../application/threat-api.port";
import { latestSchema } from "./recent-kills.client";
import { loadViewerStanding } from "./system-kills.client";
import { UniverseFileClient } from "./universe-file.client";

const GANGS_TIMEOUT_MS = 10_000;

/** Builds active gangs locally from the same published kills and private intel as the map. */
export class ThreatApiClient implements ThreatApi {
  constructor(
    private readonly intel: IntelApi,
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
  ) {}

  async gangs(characterId?: number): Promise<ApiResult<GangsResponse>> {
    try {
      const signal = AbortSignal.timeout(GANGS_TIMEOUT_MS);
      const readLatest = async () => {
        const response = await this.fetchFn("/killmails/v1/latest.json", { signal });
        if (response.status !== 403) return response;
        const renewed = await this.fetchFn("/api/v1/sessions/current", { signal });
        return renewed.ok ? this.fetchFn("/killmails/v1/latest.json", { signal }) : response;
      };
      const [session, response, universe, result] = await Promise.all([
        this.fetchFn("/api/v1/sessions/current", { signal }),
        readLatest(),
        new UniverseFileClient(this.fetchFn).load(signal),
        characterId === undefined ? null : this.intel.reports(30, characterId),
      ]);
      if (!session.ok || !response.ok) return { kind: "error", code: "unavailable" };
      const live = latestSchema.parse(await response.json());
      const now = new Date();
      if (live.coverage.blockedUntil && Date.parse(live.coverage.blockedUntil) > now.getTime())
        return { kind: "error", code: "unavailable" };
      const viewer = await loadViewerStanding(this.fetchFn, session, signal);
      if (characterId !== undefined && viewer.characterId !== characterId)
        return { kind: "error", code: "unauthorized" };
      const reports =
        result?.kind === "ok" && result.value.personalized && viewer.personalized
          ? result.value.reports
          : [];
      const groups = new Map<number, number>();
      const byId = new Map<number, (typeof live.killmails)[number]>();
      for (const kill of live.killmails) {
        if (!byId.has(kill.id) || (byId.get(kill.id)?.sequence ?? 0) < kill.sequence)
          byId.set(kill.id, kill);
      }
      const kills = [...byId.values()].map((kill) => {
        for (const p of kill.attackers)
          if (p.shipTypeId !== null && p.shipGroupId !== null)
            groups.set(p.shipTypeId, p.shipGroupId);
        return createKillmail({ ...kill, occurredAt: new Date(kill.occurredAt) });
      });
      const intel = reports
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
      const detected = detectGangsFromSources(kills, intel, now, DEFAULT_GANG_POLICY, role, friend);
      const names = new Map(universe.systems.map((s) => [s.id, s.name]));
      const gangs = detected.gangs.map((g) => ({
        id: g.id,
        memberIds: g.members,
        memberCount: g.members.length,
        lastSystemId: g.lastSeen.systemId,
        lastSystemName: names.get(g.lastSeen.systemId) ?? null,
        lastSeenAt: g.lastSeen.observedAt.toISOString(),
        lastSource: g.lastSeen.source,
        capabilities: g.capabilities,
        confidence: gangConfidence(g.lastSeen.observedAt, now, DEFAULT_GANG_POLICY),
        sightings: g.sightings.map((s) => ({
          systemId: s.systemId,
          systemName: names.get(s.systemId) ?? null,
          observedAt: s.observedAt.toISOString(),
          source: s.source,
        })),
      }));
      return { kind: "ok", value: { gangs, observedAt: now.toISOString() } };
    } catch {
      return { kind: "error", code: "unavailable" };
    }
  }
}
