import { SYSTEM_KILLS_MAX, type SystemKillsResponse } from "@yomawari/shared/activity";
import type { Killmail } from "../../domain/activity/killmail.entity";
import { lastLossAt, mergePods, type PodLoss } from "../../domain/activity/pod-merge.service";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { SystemId } from "../../shared-kernel/system-id.value";
import { ENTITY_NAME_SOURCE_TOKEN, type EntityNameSource } from "./entity-name-source.port";
import {
  FRIEND_SOURCE_TOKEN,
  type FriendSource,
  type VictimStanding,
  type ViewerAuth,
} from "./friend-source.port";
import { KILLMAIL_SOURCE_TOKEN, type KillmailSource } from "./killmail-source.port";
import { SYSTEM_KILL_SOURCE_TOKEN, type SystemKillSource } from "./system-kill-source.port";

/**
 * How far behind zKillboard's system list can be: it is served with `max-age=3600`, and our client
 * keeps it 5 minutes more. A live feed that reaches back less far may leave a gap.
 */
const SYSTEM_LIST_MAX_LAG_MS = 65 * 60 * 1000;

/** One killmail with the names of its victim; null where there is no one or no name. */
export interface SystemKill {
  readonly killmailId: number;
  readonly occurredAt: Date;
  readonly victimShipTypeId: number | null;
  readonly victimShipName: string | null;
  readonly victimCharacterId: number | null;
  readonly victimName: string | null;
  readonly victimCorporationId: number | null;
  readonly victimCorporationName: string | null;
  readonly victimAllianceId: number | null;
  readonly victimAllianceName: string | null;
  readonly victimStanding: VictimStanding;
  readonly attackerCount: number;
  readonly totalValue: number;
  /** The victim's pod, lost after this ship; its attackers are counted in `attackerCount`. */
  readonly pod: PodLoss | null;
}

export interface SystemKillsResult {
  /** Newest first. */
  readonly kills: readonly SystemKill[];
  /** What may be missing from `kills` (`SystemKillsResponse.missing`). */
  readonly missing: SystemKillsResponse["missing"];
  /** Whether the viewer's standings were read. */
  readonly personalized: boolean;
  readonly observedAt: Date;
}

/** What is the same for every viewer: the kills, with the ids to tell friends by. */
type Loaded = Omit<SystemKillsResult, "kills" | "personalized"> & {
  readonly kills: readonly (Omit<SystemKill, "victimStanding"> & {
    readonly victim: Killmail["victim"];
  })[];
};

/**
 * The latest killmails of one system with the victims' names (docs/domain/contexts.md): the live
 * feed's (`KillmailSource`), filled up with older ones from the system list (`SystemKillSource`),
 * which lags behind. Calls for the same system that overlap share one load. Rejects when the
 * system list fails and the live feed has no kill of the system.
 */
@injectable()
export class GetSystemKillsUseCase {
  private readonly inFlight = new Map<SystemId, Promise<Loaded>>();

  constructor(
    @inject(SYSTEM_KILL_SOURCE_TOKEN) private readonly killSource: SystemKillSource,
    @inject(ENTITY_NAME_SOURCE_TOKEN) private readonly nameSource: EntityNameSource,
    @inject(KILLMAIL_SOURCE_TOKEN) private readonly liveSource: KillmailSource,
    @inject(FRIEND_SOURCE_TOKEN) private readonly friendSource: FriendSource,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(systemId: SystemId, viewer: ViewerAuth | null = null): Promise<SystemKillsResult> {
    const [loaded, friends] = await Promise.all([
      this.shared(systemId),
      this.friendSource.friendsOf(viewer),
    ]);
    return {
      ...loaded,
      personalized: friends.personalized,
      kills: loaded.kills.map(({ victim, ...kill }) => ({
        ...kill,
        victimStanding:
          viewer !== null && victim.characterId === viewer.characterId
            ? "friendly"
            : friends.bandOf(victim),
      })),
    };
  }

  private shared(systemId: SystemId): Promise<Loaded> {
    let pending = this.inFlight.get(systemId);
    if (pending === undefined) {
      pending = this.load(systemId).finally(() => {
        this.inFlight.delete(systemId);
      });
      this.inFlight.set(systemId, pending);
    }
    return pending;
  }

  private async load(systemId: SystemId): Promise<Loaded> {
    const { killmails, missing } = await this.collect(systemId);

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
      kills: killmails.map(({ id, occurredAt, victim, attackers, totalValue, pod }) => ({
        killmailId: id,
        occurredAt,
        victim,
        victimShipTypeId: victim.shipTypeId,
        victimShipName: nameOf(victim.shipTypeId),
        victimCharacterId: victim.characterId,
        victimName: nameOf(victim.characterId),
        victimCorporationId: victim.corporationId,
        victimCorporationName: nameOf(victim.corporationId),
        victimAllianceId: victim.allianceId,
        victimAllianceName: nameOf(victim.allianceId),
        attackerCount: attackers.length,
        totalValue,
        pod,
      })),
      missing,
      observedAt: new Date(this.now().getTime()),
    };
  }

  private async collect(systemId: SystemId) {
    let listed: readonly Killmail[] = [];
    let listFailure: { error: unknown } | null = null;
    try {
      listed = await this.killSource.fetchSystemKills(systemId);
    } catch (error) {
      listFailure = { error };
    }
    // Read after the list, so that kills which arrived during that request are included.
    const live = await this.liveKills(systemId);
    if (listFailure !== null) {
      // No kill at all would look like a quiet system.
      if (live.length === 0) throw listFailure.error;
      const { error } = listFailure;
      console.warn(
        `Only live kills for system ${String(systemId)}: ` +
          (error instanceof Error ? error.message : String(error)),
      );
    }

    // By id; a kill in both is taken from the live feed, which is set last.
    const byId = new Map([...listed, ...live].map((kill) => [kill.id, kill]));
    const killmails = mergePods([...byId.values()])
      .sort((a, b) => lastLossAt(b).getTime() - lastLossAt(a).getTime())
      .slice(0, SYSTEM_KILLS_MAX);

    const liveSince = this.liveSource.historySince();
    let missing: SystemKillsResult["missing"] = null;
    if (listFailure !== null) {
      // A full list from the live feed has no room for older kills anyway.
      if (killmails.length < SYSTEM_KILLS_MAX) missing = "older";
    } else if (
      liveSince === null ||
      this.now().getTime() - liveSince.getTime() < SYSTEM_LIST_MAX_LAG_MS
    ) {
      missing = "recent";
    }
    return { killmails, missing };
  }

  /** The system's kills the live feed holds; none while it has no current data. */
  private async liveKills(systemId: SystemId): Promise<Killmail[]> {
    if (this.liveSource.historySince() === null) return [];
    // The epoch: everything the source still holds.
    const kills = await this.liveSource.fetchRecentKills(new Date(0));
    return kills.filter((kill) => kill.systemId === systemId);
  }
}

export const GET_SYSTEM_KILLS_USECASE_TOKEN = createToken<GetSystemKillsUseCase>(
  "activity.GetSystemKillsUseCase",
);
