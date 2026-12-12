import {
  RECENT_KILL_ATTACKER_IDS_MAX,
  RECENT_KILL_WINDOW_MS,
  RECENT_KILLS_MAX,
} from "@yomawari/shared/activity";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { SystemId } from "../../shared-kernel/system-id.value";
import { recentPresence, type SeenPlayer } from "../domain/recent-presence.service";
import { ENTITY_NAME_SOURCE_TOKEN, type EntityNameSource } from "./entity-name-source.port";
import {
  FRIEND_SOURCE_TOKEN,
  type FriendCheck,
  type FriendSource,
  type ViewerAuth,
} from "./friend-source.port";
import { KILLMAIL_SOURCE_TOKEN, type KillmailSource } from "./killmail-source.port";
import { SHIP_GROUP_SOURCE_TOKEN, type ShipGroupSource } from "./ship-group-source.port";

/** The players of one side of a system; friends are counted in and counted apart. */
export interface PlayerTally {
  readonly playerCount: number;
  readonly friendlyCount: number;
  readonly ships: readonly ShipTally[];
}

/** The players seen in one kind of ship. */
export interface ShipTally {
  readonly shipGroupId: number | null;
  readonly shipTypeId: number | null;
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
  readonly attackers: PlayerTally & { readonly characterIds: readonly number[] };
  readonly losses: PlayerTally & { readonly latestAt: Date | null };
}

export interface RecentKillsResult {
  /** One per system, the newest kill first. */
  readonly kills: readonly RecentKill[];
  /** Whether the viewer's friends were told apart. */
  readonly personalized: boolean;
  readonly observedAt: Date;
}

/** What is the same for every viewer. */
type Loaded = Awaited<ReturnType<GetRecentKillsUseCase["load"]>>;

/**
 * The kills the map reports (docs/domain/contexts.md): where players were last seen attacking or
 * losing ships in the last 15 minutes (`recentPresence`), with names, ship groups and the viewer's
 * friends counted. Calls that overlap share one load. Rejects while the killmail source has no
 * data, so that this does not look like "no kills".
 */
@injectable()
export class GetRecentKillsUseCase {
  private inFlight: Promise<Loaded> | null = null;

  constructor(
    @inject(KILLMAIL_SOURCE_TOKEN) private readonly killmailSource: KillmailSource,
    @inject(ENTITY_NAME_SOURCE_TOKEN) private readonly nameSource: EntityNameSource,
    @inject(SHIP_GROUP_SOURCE_TOKEN) private readonly shipGroupSource: ShipGroupSource,
    @inject(FRIEND_SOURCE_TOKEN) private readonly friendSource: FriendSource,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(viewer: ViewerAuth | null = null): Promise<RecentKillsResult> {
    this.inFlight ??= this.load().finally(() => {
      this.inFlight = null;
    });
    const [{ systems, names, groups, observedAt }, friends] = await Promise.all([
      this.inFlight,
      this.friendSource.friendsOf(viewer),
    ]);
    const nameOf = (id: number | null): string | null =>
      id === null ? null : (names.get(id) ?? null);
    const groupOf = (shipTypeId: number | null): number | null =>
      shipTypeId === null ? null : (groups.get(shipTypeId) ?? null);

    return {
      kills: systems.map(({ kill, attackers, losses, latestLossAt, ...system }) => ({
        ...system,
        killmailId: kill.id,
        occurredAt: kill.occurredAt,
        victimCharacterId: kill.victim.characterId,
        victimName: nameOf(kill.victim.characterId),
        victimCorporationName: nameOf(kill.victim.corporationId),
        victimAllianceId: kill.victim.allianceId,
        victimAllianceName: nameOf(kill.victim.allianceId),
        victimShipTypeId: kill.victim.shipTypeId,
        victimShipGroupId: groupOf(kill.victim.shipTypeId),
        victimShipName: nameOf(kill.victim.shipTypeId),
        attackers: {
          ...tally(attackers, friends, groupOf),
          characterIds: attackers
            .slice(0, RECENT_KILL_ATTACKER_IDS_MAX)
            .map(({ characterId }) => characterId),
        },
        losses: { ...tally(losses, friends, groupOf), latestAt: latestLossAt },
      })),
      personalized: friends.personalized,
      observedAt,
    };
  }

  private async load() {
    const observedAt = new Date(this.now().getTime());
    const systems = recentPresence(
      await this.killmailSource.fetchRecentKills(
        new Date(observedAt.getTime() - RECENT_KILL_WINDOW_MS),
      ),
    ).slice(0, RECENT_KILLS_MAX);

    const nameIds = new Set<number>();
    const shipTypeIds = new Set<number>();
    for (const { kill, attackers, losses } of systems) {
      const { shipTypeId, characterId, corporationId, allianceId } = kill.victim;
      for (const id of [shipTypeId, characterId, corporationId, allianceId]) {
        if (id !== null) nameIds.add(id);
      }
      for (const ship of [kill.victim, ...attackers, ...losses]) {
        if (ship.shipTypeId !== null) shipTypeIds.add(ship.shipTypeId);
      }
    }
    // One lookup of each kind for all the systems; the sources keep what they have already seen.
    const [names, groups] = await Promise.all([
      this.nameSource.resolveNames([...nameIds]),
      this.shipGroupSource.resolveShipGroups([...shipTypeIds]),
    ]);
    return { systems, names, groups, observedAt };
  }
}

/** Counts players by ship type (null: unknown), most first. */
function tally(
  players: readonly SeenPlayer[],
  friends: FriendCheck,
  groupOf: (shipTypeId: number | null) => number | null,
): PlayerTally {
  const ships = new Map<number | null, { count: number; friendlyCount: number }>();
  let friendlyCount = 0;
  for (const player of players) {
    const friendly = friends.isFriend(player) ? 1 : 0;
    friendlyCount += friendly;
    const ship = ships.get(player.shipTypeId) ?? { count: 0, friendlyCount: 0 };
    ships.set(player.shipTypeId, {
      count: ship.count + 1,
      friendlyCount: ship.friendlyCount + friendly,
    });
  }
  return {
    playerCount: players.length,
    friendlyCount,
    ships: [...ships]
      .map(([shipTypeId, counts]) => ({
        shipGroupId: groupOf(shipTypeId),
        shipTypeId,
        ...counts,
      }))
      .sort((a, b) => b.count - a.count || (a.shipTypeId ?? 0) - (b.shipTypeId ?? 0)),
  };
}

export const GET_RECENT_KILLS_USECASE_TOKEN = createToken<GetRecentKillsUseCase>(
  "activity.GetRecentKillsUseCase",
);
