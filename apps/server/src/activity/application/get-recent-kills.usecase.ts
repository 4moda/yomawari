import { RECENT_KILL_WINDOW_MS, RECENT_KILLS_MAX } from "@yomawari/shared/activity";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { SystemId } from "../../shared-kernel/system-id.value";
import type { Killmail } from "../domain/killmail.entity";
import { ENTITY_NAME_SOURCE_TOKEN, type EntityNameSource } from "./entity-name-source.port";
import { KILLMAIL_SOURCE_TOKEN, type KillmailSource } from "./killmail-source.port";

/** The newest killmail of one system, with its victim; null where there is no one or no name. */
export interface RecentKill {
  readonly killmailId: number;
  readonly systemId: SystemId;
  readonly occurredAt: Date;
  readonly victimCharacterId: number | null;
  readonly victimName: string | null;
  readonly victimCorporationName: string | null;
  readonly victimAllianceId: number | null;
  readonly victimAllianceName: string | null;
  readonly victimShipName: string | null;
  readonly attackerCount: number;
}

export interface RecentKillsResult {
  /** Newest first, one per system. */
  readonly kills: readonly RecentKill[];
  readonly observedAt: Date;
}

/**
 * The kills the map reports (docs/domain/contexts.md): the newest killmail of each system in the
 * last 15 minutes, with names. Calls that overlap share one answer. Rejects while the killmail
 * source has no data, so that this does not look like "no kills".
 */
@injectable()
export class GetRecentKillsUseCase {
  private inFlight: Promise<RecentKillsResult> | null = null;

  constructor(
    @inject(KILLMAIL_SOURCE_TOKEN) private readonly killmailSource: KillmailSource,
    @inject(ENTITY_NAME_SOURCE_TOKEN) private readonly nameSource: EntityNameSource,
    private readonly now: () => Date = () => new Date(),
  ) {}

  execute(): Promise<RecentKillsResult> {
    this.inFlight ??= this.load().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async load(): Promise<RecentKillsResult> {
    const observedAt = new Date(this.now().getTime());
    const kills = newestPerSystem(
      await this.killmailSource.fetchRecentKills(
        new Date(observedAt.getTime() - RECENT_KILL_WINDOW_MS),
      ),
    ).slice(0, RECENT_KILLS_MAX);

    const ids = new Set<number>();
    for (const { victim } of kills) {
      const { shipTypeId, characterId, corporationId, allianceId } = victim;
      for (const id of [shipTypeId, characterId, corporationId, allianceId]) {
        if (id !== null) ids.add(id);
      }
    }
    // One lookup for all of them; the source keeps the names it has already seen.
    const names = await this.nameSource.resolveNames([...ids]);
    const nameOf = (id: number | null): string | null =>
      id === null ? null : (names.get(id) ?? null);

    return {
      kills: kills.map(({ id, systemId, occurredAt, victim, attackers }) => ({
        killmailId: id,
        systemId,
        occurredAt,
        victimCharacterId: victim.characterId,
        victimName: nameOf(victim.characterId),
        victimCorporationName: nameOf(victim.corporationId),
        victimAllianceId: victim.allianceId,
        victimAllianceName: nameOf(victim.allianceId),
        victimShipName: nameOf(victim.shipTypeId),
        attackerCount: attackers.length,
      })),
      observedAt,
    };
  }
}

/** One killmail per system, its newest, ordered newest first. */
function newestPerSystem(kills: readonly Killmail[]): Killmail[] {
  const newestFirst = [...kills].sort(
    (a, b) => b.occurredAt.getTime() - a.occurredAt.getTime() || b.id - a.id,
  );
  const bySystem = new Map<SystemId, Killmail>();
  for (const kill of newestFirst) {
    if (!bySystem.has(kill.systemId)) bySystem.set(kill.systemId, kill);
  }
  return [...bySystem.values()];
}

export const GET_RECENT_KILLS_USECASE_TOKEN = createToken<GetRecentKillsUseCase>(
  "activity.GetRecentKillsUseCase",
);
