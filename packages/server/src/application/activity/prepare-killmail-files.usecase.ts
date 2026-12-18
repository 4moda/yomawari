import type { KillmailParticipant } from "@yomawari/shared/domain/activity/killmail.entity";
import type { EntityNameSource } from "./entity-name-source.port";
import type { FeedKill } from "./killmail-feed.port";
import type { NamedKillmail } from "./killmail-files.port";
import type { ShipGroupSource } from "./ship-group-source.port";
import type { TickerSource } from "./ticker-source.port";

/** Optional labels must not hold up the local Feed commit or its live notification. */
export const FEED_ENRICHMENT_WAIT_MS = 1_000;

function idsOf(participants: readonly KillmailParticipant[]) {
  const names = new Set<number>();
  const corporations = new Set<number>();
  const alliances = new Set<number>();
  const ships = new Set<number>();
  for (const { characterId, corporationId, allianceId, shipTypeId } of participants) {
    if (characterId !== null) names.add(characterId);
    if (corporationId !== null) corporations.add(corporationId);
    if (allianceId !== null) alliances.add(allianceId);
    if (shipTypeId !== null) ships.add(shipTypeId);
  }
  return {
    names: [...names, ...corporations, ...alliances, ...ships],
    corporations,
    alliances,
    ships,
  };
}

function known(ids: Iterable<number>, values: ReadonlyMap<number, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const id of ids) {
    const value = values.get(id);
    if (value !== undefined) result[id] = value;
  }
  return result;
}

function available<T>(
  request: Promise<ReadonlyMap<number, T>>,
  signal: AbortSignal,
): Promise<ReadonlyMap<number, T>> {
  return request.catch((error: unknown) => {
    if (!signal.aborted) console.warn("Killmail files: enrichment failed", error);
    return new Map<number, T>();
  });
}

export class PrepareKillmailFiles {
  constructor(
    private readonly names: EntityNameSource,
    private readonly tickers: TickerSource,
    private readonly ships: ShipGroupSource,
  ) {}

  async execute(
    files: readonly (FeedKill & { readonly sequence: number })[],
  ): Promise<NamedKillmail[]> {
    if (files.length === 0) return [];
    const ids = idsOf(files.flatMap(({ kill }) => [kill.victim, ...kill.attackers]));
    const deadline = new AbortController();
    const timer = setTimeout(() => {
      deadline.abort();
    }, FEED_ENRICHMENT_WAIT_MS);
    const { signal } = deadline;
    const [names, tickers, groups] = await Promise.all([
      available(this.names.resolveNames(ids.names, signal), signal),
      available(
        this.tickers.loadTickers([...ids.corporations], [...ids.alliances], signal),
        signal,
      ),
      available(this.ships.resolveShipGroups([...ids.ships], signal), signal),
    ]).finally(() => {
      clearTimeout(timer);
    });
    const withGroup = (participant: KillmailParticipant): KillmailParticipant => ({
      ...participant,
      shipGroupId:
        participant.shipGroupId ??
        (participant.shipTypeId === null ? null : (groups.get(participant.shipTypeId) ?? null)),
    });
    return files.map(({ kill, sequence, publishedMs }) => {
      const ids = idsOf([kill.victim, ...kill.attackers]);
      return {
        killmail: {
          ...kill,
          sequence,
          occurredAt: kill.occurredAt.toISOString(),
          publishedAt: new Date(publishedMs).toISOString(),
          victim: withGroup(kill.victim),
          attackers: kill.attackers.map(withGroup),
        },
        names: known(ids.names, names),
        tickers: known([...ids.corporations, ...ids.alliances], tickers),
      };
    });
  }
}
