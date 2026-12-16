import {
  RECENT_KILL_ATTACKERS_MAX,
  RECENT_KILL_PILOTS_MAX,
  RECENT_KILL_RECORDS_PER_SYSTEM,
  RECENT_KILLS_MAX,
} from "@yomawari/shared/activity";
import { REPORT_MINUTES_DEFAULT, type ReportMinutes } from "@yomawari/shared/settings";
import { POD_WINDOW_MS } from "@yomawari/domain/activity/pod-merge.service";
import {
  classifyRecentKills,
  materializeRecentKills,
  selectRecentKills,
  type KillRecord,
  type RecentKill,
  type RecentKillsLimits,
  type RecentKillsViewer,
} from "@yomawari/domain/activity/recent-kills.service";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import { ENTITY_NAME_SOURCE_TOKEN, type EntityNameSource } from "./entity-name-source.port";
import { FRIEND_SOURCE_TOKEN, type FriendSource, type ViewerAuth } from "./friend-source.port";
import { KILLMAIL_SOURCE_TOKEN, type KillmailSource } from "./killmail-source.port";
import { SHIP_GROUP_SOURCE_TOKEN, type ShipGroupSource } from "./ship-group-source.port";
import { TICKER_SOURCE_TOKEN, type TickerSource } from "./ticker-source.port";

export type {
  Combatant,
  KillRecord,
  Participant,
  Pilot,
  PlayerTally,
  RecentKill,
  ShipTally,
} from "@yomawari/domain/activity/recent-kills.service";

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

const LIMITS: RecentKillsLimits = {
  maxSystems: RECENT_KILLS_MAX,
  maxPilots: RECENT_KILL_PILOTS_MAX,
  maxRecordsPerSystem: RECENT_KILL_RECORDS_PER_SYSTEM,
  maxAttackers: RECENT_KILL_ATTACKERS_MAX,
};

/** What is the same for every viewer. */
type Loaded = Awaited<ReturnType<GetRecentKillsUseCase["load"]>>;

/**
 * The kills the map reports (docs/domain/contexts.md): where players were last seen attacking or
 * losing ships in the last `minutes` (`recentPresence`), with names, ship groups and the viewer's
 * friends told apart. Calls for the same window that overlap share one load. Rejects while the
 * killmail source has no data, so that this does not look like "no kills".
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
    const { selected, groups, since, observedAt } = loaded;
    const viewerCheck: RecentKillsViewer = {
      characterId: viewer?.characterId ?? null,
      relationOf: (who) => friends.relationOf(who),
      bandOf: (who) => friends.bandOf(who),
    };
    const classified = classifyRecentKills(selected, viewerCheck, LIMITS);

    const ids = new Set<number>();
    const add = (...values: (number | null)[]) => {
      for (const id of values) if (id !== null) ids.add(id);
    };
    for (const { system, attackers, losses } of classified.sides) {
      for (const player of [system.kill.victim, ...attackers.listed, ...losses.listed]) {
        add(player.shipTypeId, player.characterId, player.corporationId, player.allianceId);
      }
      // The counts by ship are over everyone, so their ships are named too.
      for (const { shipTypeId } of [...attackers.players, ...losses.players]) add(shipTypeId);
    }
    for (const { kill, players, listed } of classified.records) {
      for (const who of [kill.victim, ...listed]) {
        add(who.shipTypeId, who.characterId, who.corporationId, who.allianceId);
      }
      for (const { shipTypeId } of players) add(shipTypeId);
    }
    // One lookup for all the systems; the source keeps the names it has already seen.
    const names = await this.nameSource.resolveNames([...ids]);
    const shown = classified.records.flatMap(({ kill, listed }) => [kill.victim, ...listed]);
    const tickers = this.tickerSource.knownTickers(
      // An alliance's ticker is shown before the corporation's, which is then not needed.
      shown.flatMap((w) => (w.allianceId === null && w.corporationId ? [w.corporationId] : [])),
      shown.flatMap(({ allianceId }) => (allianceId === null ? [] : [allianceId])),
    );

    const assembled = materializeRecentKills(classified, viewerCheck, {
      nameOf: (id) => (id === null ? null : (names.get(id) ?? null)),
      shipGroupOf: (shipTypeId) => (shipTypeId === null ? null : (groups.get(shipTypeId) ?? null)),
      tickerOf: (who) => tickers.get(who.allianceId ?? who.corporationId ?? 0) ?? null,
    });

    return {
      ...assembled,
      since,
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
    const selected = selectRecentKills(fetched, cutoff, LIMITS);
    // Null only when the source lost its data meanwhile: then nothing is covered.
    const since = this.killmailSource.historySince() ?? observedAt;

    const shipTypeIds = new Set<number>();
    for (const { kill, attackers, losses } of selected.systems) {
      for (const { shipTypeId } of [kill.victim, ...attackers, ...losses]) {
        if (shipTypeId !== null) shipTypeIds.add(shipTypeId);
      }
    }
    for (const { kill, players } of selected.records) {
      for (const { shipTypeId } of [kill.victim, ...players]) {
        if (shipTypeId !== null) shipTypeIds.add(shipTypeId);
      }
    }
    const groups = await this.shipGroupSource.resolveShipGroups([...shipTypeIds]);
    return {
      selected,
      groups,
      since,
      observedAt,
    };
  }
}

export const GET_RECENT_KILLS_USECASE_TOKEN = createToken<GetRecentKillsUseCase>(
  "activity.GetRecentKillsUseCase",
);
