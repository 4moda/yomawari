import { SYSTEM_KILLS_MAX } from "@yomawari/shared/activity";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { SystemId } from "../../shared-kernel/system-id.value";
import { ENTITY_NAME_SOURCE_TOKEN, type EntityNameSource } from "./entity-name-source.port";
import { SYSTEM_KILL_SOURCE_TOKEN, type SystemKillSource } from "./system-kill-source.port";

/** One killmail with the names of its victim; null where there is no one or no name. */
export interface SystemKill {
  readonly killmailId: number;
  readonly occurredAt: Date;
  readonly victimShipName: string | null;
  readonly victimName: string | null;
  readonly victimCorporationName: string | null;
  readonly victimAllianceName: string | null;
  readonly attackerCount: number;
  readonly totalValue: number;
}

export interface SystemKillsResult {
  /** Newest first, at most `SYSTEM_KILLS_MAX`. */
  readonly kills: readonly SystemKill[];
  readonly observedAt: Date;
}

/**
 * The latest killmails of one system with the victims' names (docs/domain/contexts.md). Calls for
 * the same system that overlap share one answer. Rejects when the killmail source fails.
 */
@injectable()
export class GetSystemKillsUseCase {
  private readonly inFlight = new Map<SystemId, Promise<SystemKillsResult>>();

  constructor(
    @inject(SYSTEM_KILL_SOURCE_TOKEN) private readonly killSource: SystemKillSource,
    @inject(ENTITY_NAME_SOURCE_TOKEN) private readonly nameSource: EntityNameSource,
    private readonly now: () => Date = () => new Date(),
  ) {}

  execute(systemId: SystemId): Promise<SystemKillsResult> {
    let pending = this.inFlight.get(systemId);
    if (pending === undefined) {
      pending = this.load(systemId).finally(() => {
        this.inFlight.delete(systemId);
      });
      this.inFlight.set(systemId, pending);
    }
    return pending;
  }

  private async load(systemId: SystemId): Promise<SystemKillsResult> {
    const killmails = [...(await this.killSource.fetchSystemKills(systemId))]
      .sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime())
      .slice(0, SYSTEM_KILLS_MAX);

    const ids = new Set<number>();
    for (const { victim } of killmails) {
      const { shipTypeId, characterId, corporationId, allianceId } = victim;
      for (const id of [shipTypeId, characterId, corporationId, allianceId]) {
        if (id !== null) ids.add(id);
      }
    }
    const names = await this.nameSource.resolveNames([...ids]);
    const nameOf = (id: number | null): string | null =>
      id === null ? null : (names.get(id) ?? null);

    return {
      kills: killmails.map(({ id, occurredAt, victim, attackers, totalValue }) => ({
        killmailId: id,
        occurredAt,
        victimShipName: nameOf(victim.shipTypeId),
        victimName: nameOf(victim.characterId),
        victimCorporationName: nameOf(victim.corporationId),
        victimAllianceName: nameOf(victim.allianceId),
        attackerCount: attackers.length,
        totalValue,
      })),
      observedAt: new Date(this.now().getTime()),
    };
  }
}

export const GET_SYSTEM_KILLS_USECASE_TOKEN = createToken<GetSystemKillsUseCase>(
  "activity.GetSystemKillsUseCase",
);
