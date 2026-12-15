import {
  RECENT_KILL_ATTACKERS_MAX,
  RECENT_KILL_PILOTS_MAX,
  RECENT_KILL_RECORDS_PER_SYSTEM,
  RECENT_KILLS_MAX,
} from "@yomawari/shared/activity";
import { REPORT_MINUTES_DEFAULT, type ReportMinutes } from "@yomawari/shared/settings";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { SystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import type { Killmail, KillmailParticipant } from "@yomawari/domain/activity/killmail.entity";
import {
  lastLossAt,
  mergePods,
  POD_WINDOW_MS,
  type PodLoss,
} from "@yomawari/domain/activity/pod-merge.service";
import { recentPresence, type SeenPlayer } from "@yomawari/domain/activity/recent-presence.service";
import { ENTITY_NAME_SOURCE_TOKEN, type EntityNameSource } from "./entity-name-source.port";
import {
  FRIEND_SOURCE_TOKEN,
  type FriendCheck,
  type FriendSource,
  type VictimStanding,
  type ViewerAuth,
} from "./friend-source.port";
import { KILLMAIL_SOURCE_TOKEN, type KillmailSource } from "./killmail-source.port";
import { SHIP_GROUP_SOURCE_TOKEN, type ShipGroupSource } from "./ship-group-source.port";
import { TICKER_SOURCE_TOKEN, type TickerSource } from "./ticker-source.port";

/** One listed player; a name is null when there is none or it is not known. */
export interface Pilot {
  readonly characterId: number;
  readonly name: string | null;
  readonly corporationId: number | null;
  readonly corporationName: string | null;
  readonly allianceId: number | null;
  readonly allianceName: string | null;
  readonly shipTypeId: number | null;
  readonly shipGroupId: number | null;
  readonly shipName: string | null;
  /** The kill of the latest appearance. */
  readonly killmailId: number;
  readonly lastSeenAt: Date;
  readonly friendly: boolean;
}

/** The players of one side of a system; friends are counted in and counted apart. */
export interface PlayerTally {
  readonly playerCount: number;
  readonly friendlyCount: number;
  readonly ships: readonly ShipTally[];
  /** A bounded list: not friends first, newest seen first. */
  readonly pilots: readonly Pilot[];
}

/** The players seen in one kind of ship. */
export interface ShipTally {
  readonly shipGroupId: number | null;
  readonly shipTypeId: number | null;
  readonly shipName: string | null;
  readonly count: number;
  readonly friendlyCount: number;
}

/**
 * One system: one of its kills (the newest with a player attacker, else the newest) and the players
 * last seen there. A victim field is null where there is no one or no name.
 */
export interface RecentKill {
  readonly killmailId: number;
  readonly systemId: SystemId;
  readonly occurredAt: Date;
  readonly victimCharacterId: number | null;
  readonly victimName: string | null;
  readonly victimCorporationName: string | null;
  readonly victimAllianceId: number | null;
  readonly victimAllianceName: string | null;
  readonly victimShipTypeId: number | null;
  readonly victimShipGroupId: number | null;
  readonly victimShipName: string | null;
  readonly killCount: number;
  readonly newestKillAt: Date;
  readonly attackers: PlayerTally;
  readonly losses: PlayerTally & { readonly latestAt: Date | null };
}

/** Who took part in a kill, with names; an id or name is null when there is none or it is not known. */
export interface Participant {
  readonly characterId: number | null;
  readonly name: string | null;
  readonly corporationId: number | null;
  readonly corporationName: string | null;
  readonly allianceId: number | null;
  readonly allianceName: string | null;
  readonly shipTypeId: number | null;
  readonly shipGroupId: number | null;
  readonly shipName: string | null;
}

/** The same, with the ticker of their alliance (else their corporation); null while not known. */
export type Combatant = Participant & { readonly ticker: string | null };

/** One kill: who lost what, and the players who did it. A pod lost after a ship is part of it. */
export interface KillRecord {
  readonly killmailId: number;
  readonly systemId: SystemId;
  readonly occurredAt: Date;
  readonly victim: Combatant & { readonly standing: VictimStanding };
  readonly pod: PodLoss | null;
  readonly attackers: {
    /** 0 when only NPCs did it. */
    readonly playerCount: number;
    readonly ships: readonly Omit<ShipTally, "friendlyCount">[];
    /** How many of them are the viewer or their friends. */
    readonly friendlyCount: number;
    /** A bounded list: not friends first. */
    readonly pilots: readonly (Combatant & { readonly friendly: boolean })[];
  };
}

export interface RecentKillsResult {
  /** One per system, the newest kill first. */
  readonly kills: readonly RecentKill[];
  /** Each kill of a player or by players, the newest first. */
  readonly records: readonly KillRecord[];
  /** Whether older kills were left out of `records`. */
  readonly recordsTruncated: boolean;
  /** The kills go back to here; later than the window's start while the server warms up. */
  readonly since: Date;
  /** Whether systems beyond the maximum were left out. */
  readonly truncated: boolean;
  /** Whether the viewer's friends were told apart. */
  readonly personalized: boolean;
  readonly observedAt: Date;
}

/** What is the same for every viewer. */
type Loaded = Awaited<ReturnType<GetRecentKillsUseCase["load"]>>;

/** A side of a system for one viewer, before the names are looked up. */
interface Side {
  readonly players: readonly SeenPlayer[];
  readonly friendly: ReadonlySet<number>;
  readonly listed: readonly SeenPlayer[];
}

/**
 * The kills the map reports (docs/domain/contexts.md): where players were last seen attacking or
 * losing ships in the last `minutes` (`recentPresence`), with names, ship groups and the viewer's
 * friends told apart. Calls for the same window that overlap share one load. Rejects while the killmail source has no
 * data, so that this does not look like "no kills".
 */
@injectable()
export class GetRecentKillsUseCase {
  private readonly inFlight = new Map<ReportMinutes, Promise<Loaded>>();

  constructor(
    @inject(KILLMAIL_SOURCE_TOKEN) private readonly killmailSource: KillmailSource,
    @inject(ENTITY_NAME_SOURCE_TOKEN) private readonly nameSource: EntityNameSource,
    @inject(SHIP_GROUP_SOURCE_TOKEN) private readonly shipGroupSource: ShipGroupSource,
    @inject(FRIEND_SOURCE_TOKEN) private readonly friendSource: FriendSource,
    @inject(TICKER_SOURCE_TOKEN) private readonly tickerSource: TickerSource,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Until when zKillboard keeps the server off its feed; null when it does not. */
  blockedUntil(): Date | null {
    return this.killmailSource.blockedUntil();
  }

  async execute(
    viewer: ViewerAuth | null = null,
    minutes: ReportMinutes = REPORT_MINUTES_DEFAULT,
  ): Promise<RecentKillsResult> {
    let loading = this.inFlight.get(minutes);
    if (loading === undefined) {
      loading = this.load(minutes).finally(() => {
        this.inFlight.delete(minutes);
      });
      this.inFlight.set(minutes, loading);
    }
    const [loaded, friends] = await Promise.all([loading, this.friendSource.friendsOf(viewer)]);
    const { systems, groups, since, observedAt } = loaded;
    // The viewer is their own friend, also in an NPC corporation, which makes no one else one.
    const standingOf = (who: KillmailParticipant): VictimStanding =>
      viewer !== null && who.characterId === viewer.characterId ? "friendly" : friends.bandOf(who);
    const isFriend = (who: KillmailParticipant) => standingOf(who) === "friendly";
    const records = loaded.records.map(({ kill, players }) => ({
      kill,
      players,
      friendlyCount: players.filter(isFriend).length,
      // Stable: the others first, so that friends do not push them off the list.
      listed: [...players]
        .sort((a, b) => Number(isFriend(a)) - Number(isFriend(b)))
        .slice(0, RECENT_KILL_ATTACKERS_MAX),
    }));
    const sides = systems.map((system) => ({
      system,
      attackers: sideOf(system.attackers, friends),
      losses: sideOf(system.losses, friends),
    }));

    const ids = new Set<number>();
    const add = (...values: (number | null)[]) => {
      for (const id of values) if (id !== null) ids.add(id);
    };
    for (const { system, attackers, losses } of sides) {
      for (const player of [system.kill.victim, ...attackers.listed, ...losses.listed]) {
        add(player.shipTypeId, player.characterId, player.corporationId, player.allianceId);
      }
      // The counts by ship are over everyone, so their ships are named too.
      for (const { shipTypeId } of [...attackers.players, ...losses.players]) add(shipTypeId);
    }
    for (const { kill, players, listed } of records) {
      for (const who of [kill.victim, ...listed]) {
        add(who.shipTypeId, who.characterId, who.corporationId, who.allianceId);
      }
      for (const { shipTypeId } of players) add(shipTypeId);
    }
    // One lookup for all the systems; the source keeps the names it has already seen.
    const names = await this.nameSource.resolveNames([...ids]);
    const nameOf = (id: number | null): string | null =>
      id === null ? null : (names.get(id) ?? null);
    const groupOf = (shipTypeId: number | null): number | null =>
      shipTypeId === null ? null : (groups.get(shipTypeId) ?? null);
    const pilotOf =
      (friendly: ReadonlySet<number>) =>
      ({ seenAt, ...player }: SeenPlayer): Pilot => ({
        ...player,
        name: nameOf(player.characterId),
        corporationName: nameOf(player.corporationId),
        allianceName: nameOf(player.allianceId),
        shipGroupId: groupOf(player.shipTypeId),
        shipName: nameOf(player.shipTypeId),
        lastSeenAt: seenAt,
        friendly: friendly.has(player.characterId),
      });
    const tallyOf = ({ players, friendly, listed }: Side): PlayerTally => ({
      playerCount: players.length,
      friendlyCount: friendly.size,
      ships: countByShip(players, friendly).map((ship) => ({
        shipGroupId: groupOf(ship.shipTypeId),
        shipName: nameOf(ship.shipTypeId),
        ...ship,
      })),
      pilots: listed.map(pilotOf(friendly)),
    });

    const shown = records.flatMap(({ kill, listed }) => [kill.victim, ...listed]);
    const tickers = this.tickerSource.knownTickers(
      // An alliance's ticker is shown before the corporation's, which is then not needed.
      shown.flatMap((w) => (w.allianceId === null && w.corporationId ? [w.corporationId] : [])),
      shown.flatMap(({ allianceId }) => (allianceId === null ? [] : [allianceId])),
    );
    const participantOf = (who: KillmailParticipant): Combatant => ({
      characterId: who.characterId,
      name: nameOf(who.characterId),
      corporationId: who.corporationId,
      corporationName: nameOf(who.corporationId),
      allianceId: who.allianceId,
      allianceName: nameOf(who.allianceId),
      shipTypeId: who.shipTypeId,
      shipGroupId: groupOf(who.shipTypeId),
      shipName: nameOf(who.shipTypeId),
      ticker: tickers.get(who.allianceId ?? who.corporationId ?? 0) ?? null,
    });

    return {
      records: records.map(({ kill, players, friendlyCount, listed }) => ({
        killmailId: kill.id,
        systemId: kill.systemId,
        occurredAt: kill.occurredAt,
        pod: kill.pod,
        victim: { ...participantOf(kill.victim), standing: standingOf(kill.victim) },
        attackers: {
          playerCount: players.length,
          ships: countByShip(players, new Set()).map(({ shipTypeId, count }) => ({
            shipTypeId,
            shipGroupId: groupOf(shipTypeId),
            shipName: nameOf(shipTypeId),
            count,
          })),
          friendlyCount,
          pilots: listed.map((who) => ({ ...participantOf(who), friendly: isFriend(who) })),
        },
      })),
      recordsTruncated: loaded.recordsTruncated,
      kills: sides.map(({ system, attackers, losses }) => {
        const { kill } = system;
        return {
          killmailId: kill.id,
          systemId: system.systemId,
          occurredAt: kill.occurredAt,
          victimCharacterId: kill.victim.characterId,
          victimName: nameOf(kill.victim.characterId),
          victimCorporationName: nameOf(kill.victim.corporationId),
          victimAllianceId: kill.victim.allianceId,
          victimAllianceName: nameOf(kill.victim.allianceId),
          victimShipTypeId: kill.victim.shipTypeId,
          victimShipGroupId: groupOf(kill.victim.shipTypeId),
          victimShipName: nameOf(kill.victim.shipTypeId),
          killCount: system.killCount,
          newestKillAt: system.newestKillAt,
          attackers: tallyOf(attackers),
          losses: { ...tallyOf(losses), latestAt: system.latestLossAt },
        };
      }),
      since,
      truncated: loaded.truncated,
      personalized: friends.personalized,
      observedAt,
    };
  }

  private async load(minutes: ReportMinutes) {
    const observedAt = new Date(this.now().getTime());
    const cutoff = new Date(observedAt.getTime() - minutes * 60 * 1000);
    // Also the ships just before the window, whose pods may be in it: without them such a pod would
    // turn into a kill of its own.
    const fetched = await this.killmailSource.fetchRecentKills(
      new Date(cutoff.getTime() - POD_WINDOW_MS),
    );
    const all = recentPresence(fetched.filter(({ occurredAt }) => occurredAt >= cutoff));
    const systems = all.slice(0, RECENT_KILLS_MAX);
    const allRecords = recordsOf(fetched, cutoff);
    const records = boundedRecords(
      allRecords,
      systems.map(({ systemId }) => systemId),
    );
    // Null only when the source lost its data meanwhile: then nothing is covered.
    const since = this.killmailSource.historySince() ?? observedAt;

    const shipTypeIds = new Set<number>();
    for (const { kill, attackers, losses } of systems) {
      for (const { shipTypeId } of [kill.victim, ...attackers, ...losses]) {
        if (shipTypeId !== null) shipTypeIds.add(shipTypeId);
      }
    }
    for (const { kill, players } of records) {
      for (const { shipTypeId } of [kill.victim, ...players]) {
        if (shipTypeId !== null) shipTypeIds.add(shipTypeId);
      }
    }
    const groups = await this.shipGroupSource.resolveShipGroups([...shipTypeIds]);
    return {
      systems,
      records,
      groups,
      since,
      truncated: all.length > systems.length,
      recordsTruncated: allRecords.length > records.length,
      observedAt,
    };
  }
}

/** A player in an attacker list, not an NPC. */
type Player = KillmailParticipant & { readonly characterId: number };

/**
 * The kills since `cutoff` with a player on either side, the newest first, each with its player
 * attackers. A pod lost after a ship is one with it (`mergePods`), as new as the pod.
 */
function recordsOf(kills: readonly Killmail[], cutoff: Date) {
  return mergePods(kills)
    .filter((kill) => lastLossAt(kill) >= cutoff)
    .sort((a, b) => lastLossAt(b).getTime() - lastLossAt(a).getTime() || b.id - a.id)
    .map((kill) => ({
      kill,
      players: kill.attackers.filter((who): who is Player => who.characterId !== null),
    }))
    .filter(({ kill, players }) => kill.victim.characterId !== null || players.length > 0);
}

/**
 * The newest kills of each system, for every system of the map's reports, and for others (where
 * all have moved on) while there is room.
 */
function boundedRecords<T extends { readonly kill: Killmail }>(
  records: readonly T[],
  reported: readonly SystemId[],
): T[] {
  const counts = new Map<SystemId, number>(reported.map((systemId) => [systemId, 0]));
  return records.filter(({ kill }) => {
    const count = counts.get(kill.systemId) ?? (counts.size < RECENT_KILLS_MAX ? 0 : null);
    if (count === null || count >= RECENT_KILL_RECORDS_PER_SYSTEM) return false;
    counts.set(kill.systemId, count + 1);
    return true;
  });
}

/** Tells the friends of one side apart and chooses whom to list: the others first. */
function sideOf(players: readonly SeenPlayer[], friends: FriendCheck): Side {
  const friendly = new Set(
    players
      .filter((player) => friends.relationOf(player) === "friendly")
      .map(({ characterId }) => characterId),
  );
  // Stable: each part stays newest first.
  const listed = [...players]
    .sort((a, b) => Number(friendly.has(a.characterId)) - Number(friendly.has(b.characterId)))
    .slice(0, RECENT_KILL_PILOTS_MAX);
  return { players, friendly, listed };
}

/** Counts players by ship type (null: unknown), most first. */
function countByShip(
  players: readonly Pick<SeenPlayer, "characterId" | "shipTypeId">[],
  friendly: ReadonlySet<number>,
): Omit<ShipTally, "shipGroupId" | "shipName">[] {
  const ships = new Map<number | null, { count: number; friendlyCount: number }>();
  for (const { characterId, shipTypeId } of players) {
    const ship = ships.get(shipTypeId) ?? { count: 0, friendlyCount: 0 };
    ships.set(shipTypeId, {
      count: ship.count + 1,
      friendlyCount: ship.friendlyCount + (friendly.has(characterId) ? 1 : 0),
    });
  }
  return [...ships]
    .map(([shipTypeId, counts]) => ({ shipTypeId, ...counts }))
    .sort((a, b) => b.count - a.count || (a.shipTypeId ?? 0) - (b.shipTypeId ?? 0));
}

export const GET_RECENT_KILLS_USECASE_TOKEN = createToken<GetRecentKillsUseCase>(
  "activity.GetRecentKillsUseCase",
);
