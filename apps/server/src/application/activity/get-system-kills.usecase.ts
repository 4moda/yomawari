import { SYSTEM_KILLS_MAX, type SystemKillsResponse } from "@yomawari/shared/activity";
import type { Killmail } from "@yomawari/domain/activity/killmail.entity";
import { lastLossAt, mergePods, type PodLoss } from "@yomawari/domain/activity/pod-merge.service";
import {
  fetchedKillList,
  isCoveredByLiveFeed,
  isRefreshDue,
  killListExpiresAt,
  mergeKillLists,
  withLiveKills,
  type SystemKillList,
} from "@yomawari/domain/activity/system-kill-list.value";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { SystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import { ENTITY_NAME_SOURCE_TOKEN, type EntityNameSource } from "./entity-name-source.port";
import {
  FRIEND_SOURCE_TOKEN,
  type FriendSource,
  type VictimStanding,
  type ViewerAuth,
} from "./friend-source.port";
import { KILLMAIL_SOURCE_TOKEN, type KillmailSource } from "./killmail-source.port";
import { SYSTEM_KILL_SOURCE_TOKEN, type SystemKillSource } from "./system-kill-source.port";
import {
  SYSTEM_KILL_LIST_REPOSITORY_TOKEN,
  type SystemKillListRepository,
} from "./system-kill-list-repository.port";
import { TICKER_SOURCE_TOKEN, type TickerSource } from "./ticker-source.port";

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
  /** Their alliance's ticker, else the corporation's; null while not known. */
  readonly victimTicker: string | null;
  readonly victimStanding: VictimStanding;
  /** The ship of the final blow, else of the first attacker listed. */
  readonly attackerShipTypeId: number | null;
  readonly attackerShipName: string | null;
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
 * The latest killmails of one system with the victims' names (docs/domain/contexts.md): the saved
 * list (`SystemKillListRepository`) with the live feed's kills (`KillmailSource`). zKillboard's
 * system list (`SystemKillSource`) is asked when there is no saved one, and again when it is due
 * (ADR 0018) — behind the answer, unless the answer would be an empty one that may miss kills.
 * Calls for the same system that overlap share one load. Rejects when there is no kill to show and
 * the system list, needed for that, fails.
 */
@injectable()
export class GetSystemKillsUseCase {
  private readonly inFlight = new Map<SystemId, Promise<Loaded>>();

  constructor(
    @inject(SYSTEM_KILL_SOURCE_TOKEN) private readonly killSource: SystemKillSource,
    @inject(ENTITY_NAME_SOURCE_TOKEN) private readonly nameSource: EntityNameSource,
    @inject(KILLMAIL_SOURCE_TOKEN) private readonly liveSource: KillmailSource,
    @inject(FRIEND_SOURCE_TOKEN) private readonly friendSource: FriendSource,
    @inject(SYSTEM_KILL_LIST_REPOSITORY_TOKEN) private readonly lists: SystemKillListRepository,
    @inject(TICKER_SOURCE_TOKEN) private readonly tickerSource: TickerSource,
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
    for (const { victim, attackers } of killmails) {
      const { shipTypeId, characterId, corporationId, allianceId } = victim;
      for (const id of [shipTypeId, characterId, corporationId, allianceId]) {
        if (id !== null) ids.add(id);
      }
      const attackerShip = attackers[0]?.shipTypeId;
      if (attackerShip) ids.add(attackerShip);
    }
    const names = await this.nameSource.resolveNames([...ids]);
    const nameOf = (id: number | null): string | null =>
      id === null ? null : (names.get(id) ?? null);
    const victims = killmails.map(({ victim }) => victim);
    const tickers = this.tickerSource.knownTickers(
      // An alliance's ticker is shown before the corporation's, which is then not needed.
      victims.flatMap((v) => (v.allianceId === null && v.corporationId ? [v.corporationId] : [])),
      victims.flatMap(({ allianceId }) => (allianceId === null ? [] : [allianceId])),
    );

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
        victimTicker: tickers.get(victim.allianceId ?? victim.corporationId ?? 0) ?? null,
        attackerShipTypeId: attackers[0]?.shipTypeId ?? null,
        attackerShipName: nameOf(attackers[0]?.shipTypeId ?? null),
        attackerCount: attackers.length,
        totalValue,
        pod,
      })),
      missing,
      observedAt: new Date(this.now().getTime()),
    };
  }

  private async collect(systemId: SystemId) {
    let list = await this.saved(systemId);
    let live = await this.liveKills(systemId);
    let covered = list !== null && this.isCovered(list);
    const due = list === null || isRefreshDue(list, covered, this.now());
    // No saved list, or nothing to show from one that may miss kills: wait for zKillboard.
    const waits =
      list === null || (due && !covered && list.kills.length === 0 && live.length === 0);
    let listFailure: { error: unknown } | null = null;
    if (waits) {
      try {
        list = await this.refresh(systemId);
      } catch (error) {
        listFailure = { error };
      }
      // Read after the list, so that kills which arrived during that request are included.
      live = await this.liveKills(systemId);
      covered = list !== null && this.isCovered(list);
    }
    if (listFailure !== null) {
      // No kill at all would look like a quiet system.
      if (live.length === 0) throw listFailure.error;
      warnListFailure(systemId, listFailure.error);
    }
    // Saved, so that the live feed's kills outlast what the feed holds.
    if (list !== null) {
      list = await this.keep(withLiveKills(list, live, covered, this.now(), SYSTEM_KILLS_MAX));
    }
    if (due && !waits) {
      this.refresh(systemId).catch((error: unknown) => {
        warnListFailure(systemId, error);
      });
    }

    // By id; a kill in both is taken from the live feed, which is set last.
    const byId = new Map([...(list?.kills ?? []), ...live].map((kill) => [kill.id, kill]));
    const killmails = mergePods([...byId.values()])
      .sort((a, b) => lastLossAt(b).getTime() - lastLossAt(a).getTime())
      .slice(0, SYSTEM_KILLS_MAX);

    let missing: SystemKillsResult["missing"] = null;
    if (list === null) {
      // A full list from the live feed has no room for older kills anyway.
      if (killmails.length < SYSTEM_KILLS_MAX) missing = "older";
    } else if (!covered) {
      missing = "recent";
    }
    return { killmails, missing };
  }

  private isCovered(list: SystemKillList): boolean {
    return isCoveredByLiveFeed(list, this.liveSource.historySince());
  }

  /** The saved list, unless it has expired. */
  private async saved(systemId: SystemId): Promise<SystemKillList | null> {
    const list = await this.lists.get(systemId);
    return list !== null && this.now() < killListExpiresAt(list) ? list : null;
  }

  /** Saves what `list` adds to the saved one, which may have changed meanwhile. */
  private async keep(list: SystemKillList): Promise<SystemKillList> {
    const merged = mergeKillLists(await this.saved(list.systemId), list, SYSTEM_KILLS_MAX);
    await this.lists.put(merged);
    return merged;
  }

  /** Reads zKillboard's list (the client paces and caches its requests) and saves it. */
  private async refresh(systemId: SystemId): Promise<SystemKillList> {
    const kills = await this.killSource.fetchSystemKills(systemId);
    return this.keep(fetchedKillList(systemId, kills, this.now()));
  }

  /** The system's kills the live feed holds; none while it has no current data. */
  private async liveKills(systemId: SystemId): Promise<Killmail[]> {
    if (this.liveSource.historySince() === null) return [];
    // The epoch: everything the source still holds.
    const kills = await this.liveSource.fetchRecentKills(new Date(0));
    return kills.filter((kill) => kill.systemId === systemId);
  }
}

function warnListFailure(systemId: SystemId, error: unknown): void {
  console.warn(
    `Could not read zKillboard's kills of system ${String(systemId)}: ` +
      (error instanceof Error ? error.message : String(error)),
  );
}

export const GET_SYSTEM_KILLS_USECASE_TOKEN = createToken<GetSystemKillsUseCase>(
  "activity.GetSystemKillsUseCase",
);
