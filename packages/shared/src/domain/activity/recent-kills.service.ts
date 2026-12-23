import type { SystemId } from "../shared-kernel/system-id.value";
import type { Killmail, KillmailParticipant } from "./killmail.entity";
import { lastLossAt, mergePods, type KillWithPod, type PodLoss } from "./pod-merge.service";
import { recentPresence, type SeenPlayer, type SystemPresence } from "./recent-presence.service";

/** The viewer's standing towards a victim; "friendly" also for the viewer themselves. */
export type VictimStanding = "friendly" | "neutral" | "bad" | "terrible";

/** Coarse relation towards a player for map presence tallies. */
export type RecentKillRelation = "friendly" | "neutral" | "hostile";

/** Identifying fields of a participant used to determine relation or standing. */
export interface RecentKillParticipantRef {
  readonly characterId: number | null;
  readonly corporationId: number | null;
  readonly allianceId: number | null;
}

/** How the viewer tells friends and standings apart. */
export interface RecentKillsViewer {
  readonly characterId: number | null;
  readonly relationOf: (who: RecentKillParticipantRef) => RecentKillRelation;
  readonly bandOf: (who: RecentKillParticipantRef) => VictimStanding;
}

/** Upper bounds on the assembled map reports and kill records. */
export interface RecentKillsLimits {
  readonly maxSystems: number;
  readonly maxPilots: number;
  readonly maxRecordsPerSystem: number;
  readonly maxAttackers: number;
}

export const DEFAULT_RECENT_KILLS_LIMITS: RecentKillsLimits = {
  maxSystems: 200,
  maxPilots: 50,
  maxRecordsPerSystem: 20,
  maxAttackers: 5,
};

/** Name, ship group and ticker resolvers used when materializing recent kills. */
export interface RecentKillsLookup {
  readonly nameOf: (id: number | null) => string | null;
  readonly shipGroupOf: (shipTypeId: number | null) => number | null;
  readonly tickerOf: (participant: {
    readonly corporationId: number | null;
    readonly allianceId: number | null;
  }) => string | null;
}

/** Lookup for `assembleRecentKills`; `shipGroupOf` defaults to reading `shipGroupId` from the kills. */
export interface AssembleRecentKillsLookup {
  readonly nameOf: RecentKillsLookup["nameOf"];
  readonly shipGroupOf?: RecentKillsLookup["shipGroupOf"];
  readonly tickerOf: RecentKillsLookup["tickerOf"];
}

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

/** The players seen in one kind of ship. */
export interface ShipTally {
  readonly shipGroupId: number | null;
  readonly shipTypeId: number | null;
  readonly shipName: string | null;
  readonly count: number;
  readonly friendlyCount: number;
}

/** The players of one side of a system; friends are counted in and counted apart. */
export interface PlayerTally {
  readonly playerCount: number;
  readonly friendlyCount: number;
  readonly ships: readonly ShipTally[];
  /** A bounded list: not friends first, newest seen first. */
  readonly pilots: readonly Pilot[];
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
    /** All player identities after pod merge, not just the ones in the bounded display list. */
    readonly playerIds: readonly number[];
    readonly ships: readonly ShipTally[];
    /** How many of them are the viewer or their friends. */
    readonly friendlyCount: number;
    /** A bounded list: not friends first. */
    readonly pilots: readonly (Combatant & { readonly friendly: boolean })[];
  };
}

/** A player in an attacker list, not an NPC. */
export type PlayerParticipant = KillmailParticipant & { readonly characterId: number };

/** One kill selected for the records list, before viewer classification and name lookup. */
export interface SelectedKillRecord {
  readonly kill: KillWithPod;
  readonly players: readonly PlayerParticipant[];
}

/** Systems and records selected from a killmail window, independent of viewer and names. */
export interface SelectedRecentKills {
  readonly systems: readonly SystemPresence[];
  readonly records: readonly SelectedKillRecord[];
  readonly truncated: boolean;
  readonly recordsTruncated: boolean;
}

/** A side of a system for one viewer, before names are looked up. */
export interface ClassifiedSide {
  readonly players: readonly SeenPlayer[];
  readonly friendly: ReadonlySet<number>;
  readonly listed: readonly SeenPlayer[];
}

/** One system's attacker and loss sides classified for a viewer. */
export interface ClassifiedSystem {
  readonly system: SystemPresence;
  readonly attackers: ClassifiedSide;
  readonly losses: ClassifiedSide;
}

/** One kill record classified for a viewer, before names and tickers are looked up. */
export interface ClassifiedKillRecord {
  readonly kill: KillWithPod;
  readonly players: readonly PlayerParticipant[];
  readonly friendlyCount: number;
  readonly listed: readonly PlayerParticipant[];
}

/** Systems and records classified for a viewer, ready for name/ticker materialization. */
export interface ClassifiedRecentKills {
  readonly sides: readonly ClassifiedSystem[];
  readonly records: readonly ClassifiedKillRecord[];
  readonly truncated: boolean;
  readonly recordsTruncated: boolean;
}

/** Assembled recent kills and kill records for the map and feed. */
export interface AssembledRecentKills {
  readonly kills: readonly RecentKill[];
  readonly records: readonly KillRecord[];
  readonly truncated: boolean;
  readonly recordsTruncated: boolean;
}

export interface AssembleRecentKillsInput {
  readonly kills: readonly Killmail[];
  readonly cutoff: Date;
  readonly viewer: RecentKillsViewer;
  readonly lookup: AssembleRecentKillsLookup;
  readonly limits?: RecentKillsLimits;
}

/**
 * Selects the bounded system presences and kill records for a window starting at `cutoff`.
 * `kills` may include ships up to `POD_WINDOW_MS` before `cutoff` so pods inside the window merge
 * with their ship; presence counts only kills with `occurredAt >= cutoff`.
 */
export function selectRecentKills(
  kills: readonly Killmail[],
  cutoff: Date,
  limits: RecentKillsLimits = DEFAULT_RECENT_KILLS_LIMITS,
): SelectedRecentKills {
  const all = recentPresence(kills.filter(({ occurredAt }) => occurredAt >= cutoff));
  const systems = all.slice(0, limits.maxSystems);
  const allRecords = recordsOf(kills, cutoff);
  const records = boundedRecords(
    allRecords,
    systems.map(({ systemId }) => systemId),
    limits,
  );
  return {
    systems,
    records,
    truncated: all.length > systems.length,
    recordsTruncated: allRecords.length > records.length,
  };
}

/**
 * Classifies friends and orders bounded pilot/attacker lists (non-friends first) for `viewer`.
 */
export function classifyRecentKills(
  selected: SelectedRecentKills,
  viewer: RecentKillsViewer,
  limits: RecentKillsLimits = DEFAULT_RECENT_KILLS_LIMITS,
): ClassifiedRecentKills {
  const isRecordFriend = (who: KillmailParticipant) => standingOf(viewer, who) === "friendly";
  const records = selected.records.map(({ kill, players }) => ({
    kill,
    players,
    friendlyCount: players.filter(isRecordFriend).length,
    // Stable: the others first, so that friends do not push them off the list.
    listed: [...players]
      .sort((a, b) => Number(isRecordFriend(a)) - Number(isRecordFriend(b)))
      .slice(0, limits.maxAttackers),
  }));
  const sides = selected.systems.map((system) => ({
    system,
    attackers: sideOf(system.attackers, viewer, limits.maxPilots),
    losses: sideOf(system.losses, viewer, limits.maxPilots),
  }));
  return {
    sides,
    records,
    truncated: selected.truncated,
    recordsTruncated: selected.recordsTruncated,
  };
}

/**
 * Materializes classified systems and records with names, ship groups, tickers and standings.
 */
export function materializeRecentKills(
  classified: ClassifiedRecentKills,
  viewer: RecentKillsViewer,
  lookup: RecentKillsLookup,
): AssembledRecentKills {
  const { nameOf, shipGroupOf, tickerOf } = lookup;
  const isRecordFriend = (who: KillmailParticipant) => standingOf(viewer, who) === "friendly";

  const pilotOf =
    (friendly: ReadonlySet<number>) =>
    ({ seenAt, ...player }: SeenPlayer): Pilot => ({
      ...player,
      name: nameOf(player.characterId),
      corporationName: nameOf(player.corporationId),
      allianceName: nameOf(player.allianceId),
      shipGroupId: shipGroupOf(player.shipTypeId),
      shipName: nameOf(player.shipTypeId),
      lastSeenAt: seenAt,
      friendly: friendly.has(player.characterId),
    });

  const tallyOf = ({ players, friendly, listed }: ClassifiedSide): PlayerTally => ({
    playerCount: players.length,
    friendlyCount: friendly.size,
    ships: countByShip(players, friendly).map((ship) => ({
      shipGroupId: shipGroupOf(ship.shipTypeId),
      shipName: nameOf(ship.shipTypeId),
      ...ship,
    })),
    pilots: listed.map(pilotOf(friendly)),
  });

  const participantOf = (who: KillmailParticipant): Combatant => ({
    characterId: who.characterId,
    name: nameOf(who.characterId),
    corporationId: who.corporationId,
    corporationName: nameOf(who.corporationId),
    allianceId: who.allianceId,
    allianceName: nameOf(who.allianceId),
    shipTypeId: who.shipTypeId,
    shipGroupId: shipGroupOf(who.shipTypeId),
    shipName: nameOf(who.shipTypeId),
    ticker: tickerOf(who),
  });

  return {
    records: classified.records.map(({ kill, players, friendlyCount, listed }) => ({
      killmailId: kill.id,
      systemId: kill.systemId,
      occurredAt: kill.occurredAt,
      pod: kill.pod,
      victim: { ...participantOf(kill.victim), standing: standingOf(viewer, kill.victim) },
      attackers: {
        playerCount: players.length,
        playerIds: players.map(({ characterId }) => characterId),
        ships: countByShip(
          players,
          new Set(players.filter(isRecordFriend).map(({ characterId }) => characterId)),
        ).map((ship) => ({
          shipGroupId: shipGroupOf(ship.shipTypeId),
          shipName: nameOf(ship.shipTypeId),
          ...ship,
        })),
        friendlyCount,
        pilots: listed.map((who) => ({ ...participantOf(who), friendly: isRecordFriend(who) })),
      },
    })),
    recordsTruncated: classified.recordsTruncated,
    kills: classified.sides.map(({ system, attackers, losses }) => {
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
        victimShipGroupId: shipGroupOf(kill.victim.shipTypeId),
        victimShipName: nameOf(kill.victim.shipTypeId),
        killCount: system.killCount,
        newestKillAt: system.newestKillAt,
        attackers: tallyOf(attackers),
        losses: { ...tallyOf(losses), latestAt: system.latestLossAt },
      };
    }),
    truncated: classified.truncated,
  };
}

/**
 * Pure assembly of recent kills and kill records (docs/domain/contexts.md, `recentKills`).
 * Shared between the server use case and browser-side assembly from killmail files.
 */
export function assembleRecentKills(input: AssembleRecentKillsInput): AssembledRecentKills {
  const limits = input.limits ?? DEFAULT_RECENT_KILLS_LIMITS;
  const selected = selectRecentKills(input.kills, input.cutoff, limits);
  const classified = classifyRecentKills(selected, input.viewer, limits);
  const shipGroupOf = input.lookup.shipGroupOf ?? buildShipGroupLookup(input.kills);
  return materializeRecentKills(classified, input.viewer, {
    nameOf: input.lookup.nameOf,
    shipGroupOf,
    tickerOf: input.lookup.tickerOf,
  });
}

// The viewer is their own friend, also in an NPC corporation, which makes no one else one.
function standingOf(viewer: RecentKillsViewer, who: RecentKillParticipantRef): VictimStanding {
  return viewer.characterId !== null && who.characterId === viewer.characterId
    ? "friendly"
    : viewer.bandOf(who);
}

/** A kill with its player attackers: NPCs are not counted. */
export function selectedRecord(kill: KillWithPod): SelectedKillRecord {
  return {
    kill,
    players: kill.attackers.filter((who): who is PlayerParticipant => who.characterId !== null),
  };
}

/**
 * The kills since `cutoff` with a player on either side, the newest first, each with its player
 * attackers. A pod lost after a ship is one with it (`mergePods`), as new as the pod.
 */
function recordsOf(kills: readonly Killmail[], cutoff: Date): SelectedKillRecord[] {
  return mergePods(kills)
    .filter((kill) => lastLossAt(kill) >= cutoff)
    .sort((a, b) => lastLossAt(b).getTime() - lastLossAt(a).getTime() || b.id - a.id)
    .map(selectedRecord)
    .filter(({ kill, players }) => kill.victim.characterId !== null || players.length > 0);
}

/**
 * The newest kills of each system, for every system of the map's reports, and for others (where
 * all have moved on) while there is room.
 */
function boundedRecords<T extends { readonly kill: Killmail }>(
  records: readonly T[],
  reported: readonly SystemId[],
  limits: RecentKillsLimits,
): T[] {
  const counts = new Map<SystemId, number>(reported.map((systemId) => [systemId, 0]));
  return records.filter(({ kill }) => {
    const count = counts.get(kill.systemId) ?? (counts.size < limits.maxSystems ? 0 : null);
    if (count === null || count >= limits.maxRecordsPerSystem) return false;
    counts.set(kill.systemId, count + 1);
    return true;
  });
}

/** Tells the friends of one side apart and chooses whom to list: the others first. */
function sideOf(
  players: readonly SeenPlayer[],
  viewer: RecentKillsViewer,
  maxPilots: number,
): ClassifiedSide {
  const friendly = new Set(
    players
      .filter((player) => viewer.relationOf(player) === "friendly")
      .map(({ characterId }) => characterId),
  );
  // Stable: each part stays newest first.
  const listed = [...players]
    .sort((a, b) => Number(friendly.has(a.characterId)) - Number(friendly.has(b.characterId)))
    .slice(0, maxPilots);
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

/** The ship group of each ship type, as the kills themselves say it. */
export function buildShipGroupLookup(
  kills: readonly Killmail[],
): (shipTypeId: number | null) => number | null {
  const groups = new Map<number, number>();
  const add = (who: KillmailParticipant) => {
    if (who.shipTypeId !== null && who.shipGroupId !== null && !groups.has(who.shipTypeId)) {
      groups.set(who.shipTypeId, who.shipGroupId);
    }
  };
  for (const kill of kills) {
    add(kill.victim);
    for (const attacker of kill.attackers) add(attacker);
  }
  return (shipTypeId) => (shipTypeId === null ? null : (groups.get(shipTypeId) ?? null));
}
