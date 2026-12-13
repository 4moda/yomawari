import { RECENT_KILL_PILOTS_MAX, RECENT_KILLS_MAX } from "@yomawari/shared/activity";
import { REPORT_MINUTES_DEFAULT, type ReportMinutes } from "@yomawari/shared/settings";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { SystemId } from "../../shared-kernel/system-id.value";
import { recentPresence, type SeenPlayer } from "../../domain/activity/recent-presence.service";
import { ENTITY_NAME_SOURCE_TOKEN, type EntityNameSource } from "./entity-name-source.port";
import {
  FRIEND_SOURCE_TOKEN,
  type FriendCheck,
  type FriendSource,
  type ViewerAuth,
} from "./friend-source.port";
import { KILLMAIL_SOURCE_TOKEN, type KillmailSource } from "./killmail-source.port";
import { SHIP_GROUP_SOURCE_TOKEN, type ShipGroupSource } from "./ship-group-source.port";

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

export interface RecentKillsResult {
  /** One per system, the newest kill first. */
  readonly kills: readonly RecentKill[];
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
    const [{ systems, groups, since, truncated, observedAt }, friends] = await Promise.all([
      loading,
      this.friendSource.friendsOf(viewer),
    ]);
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

    return {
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
      truncated,
      personalized: friends.personalized,
      observedAt,
    };
  }

  private async load(minutes: ReportMinutes) {
    const observedAt = new Date(this.now().getTime());
    const all = recentPresence(
      await this.killmailSource.fetchRecentKills(
        new Date(observedAt.getTime() - minutes * 60 * 1000),
      ),
    );
    const systems = all.slice(0, RECENT_KILLS_MAX);
    // Null only when the source lost its data meanwhile: then nothing is covered.
    const since = this.killmailSource.historySince() ?? observedAt;

    const shipTypeIds = new Set<number>();
    for (const { kill, attackers, losses } of systems) {
      for (const { shipTypeId } of [kill.victim, ...attackers, ...losses]) {
        if (shipTypeId !== null) shipTypeIds.add(shipTypeId);
      }
    }
    const groups = await this.shipGroupSource.resolveShipGroups([...shipTypeIds]);
    return { systems, groups, since, truncated: all.length > systems.length, observedAt };
  }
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
  players: readonly SeenPlayer[],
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
