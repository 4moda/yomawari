import type { Report, Sighting } from "./report.value";

// Which new enemy reports raise an alert (docs/domain/contexts.md, "EnemyAlert").

/** A system that already alerted is not sounded again for this long. */
export const ALERT_COOLDOWN_MS = 60_000;
/** Up to this many jumps an alert is urgent: the character's system and those next to it. */
export const CLOSE_JUMPS = 1;

/** Where something new was reported: what the card says. */
export interface AlertNews {
  readonly systemId: number;
  readonly source: "killmail" | "intel";
  /** When the newest of what is new was seen. */
  readonly at: number;
  /** Everyone the report names there, not only the new ones. */
  readonly side: Sighting;
  /** Intel said "nv": there, but not to be seen. */
  readonly notVisible: boolean;
  /** Raises an alert of its own, with a sound; false only brings a card up to date. */
  readonly sounds: boolean;
}

export interface AlertMemory {
  /** One key for each kill and intel line already met. */
  readonly seen: ReadonlySet<string>;
  /** When each system last raised an alert. */
  readonly soundedAt: ReadonlyMap<number, number>;
}

export const NO_MEMORY: AlertMemory = { seen: new Set(), soundedAt: new Map() };

interface Item {
  readonly news: Omit<AlertNews, "sounds" | "at">;
  /** Each thing in it that can be new, with when it was seen. */
  readonly keys: readonly { key: string; at: number }[];
}

function intelKey({ systemId, id }: IntelObservation): string {
  return `intel ${String(systemId)} ${id}`;
}

/**
 * What a report says of enemies there: who attacked (by killmails) and what intel said. Enemies
 * who only lost a ship are no alert.
 */
function itemsOf({ systemId, enemies, intel }: Report): Item[] {
  const items: Item[] = [];
  if (enemies) {
    items.push({
      news: { systemId, source: "killmail", side: enemies, notVisible: false },
      // Each pilot links to the newest killmail they are on, so the link tells the kills apart.
      keys: enemies.pilots.map(({ link, seenAt }) => ({ key: `kill ${String(link)}`, at: seenAt })),
    });
  }
  if (intel) {
    items.push({
      news: { systemId, source: "intel", side: intel, notVisible: intel.notVisible },
      keys: [{ key: intelKey({ systemId, id: intel.id }), at: intel.at }],
    });
  }
  return items;
}

export interface IntelObservation {
  readonly systemId: number;
  readonly id: string;
}

interface AlertContext {
  /** Only what was seen after this is new: what was there when the page loaded is not. */
  readonly since: number;
  readonly now: number;
  /** Jumps from where the character is; null while that is not known (then nothing alerts). */
  readonly distances: ReadonlyMap<number, number> | null;
  readonly maxJumps: number;
  readonly liveKillLinks?: ReadonlySet<string>;
  readonly killCutoff?: number;
  readonly observedIntel?: readonly IntelObservation[];
}

/**
 * What is new in `reports` and near enough, one for each system. Everything in them is remembered,
 * also what is too far or cannot be placed, so that it does not alert later.
 */
export function newAlerts(
  memory: AlertMemory,
  reports: readonly Report[],
  { since, now, distances, maxJumps, liveKillLinks, killCutoff, observedIntel }: AlertContext,
): { memory: AlertMemory; news: AlertNews[] } {
  const seen = new Set(memory.seen);
  const bySystem = new Map<number, Omit<AlertNews, "sounds">>();
  for (const { news, keys } of reports.flatMap(itemsOf)) {
    const fresh = keys.filter(
      ({ key, at }) =>
        !memory.seen.has(key) &&
        at > since &&
        (news.source === "intel" ||
          ((killCutoff === undefined || at > killCutoff) &&
            (liveKillLinks === undefined || liveKillLinks.has(key.slice("kill ".length))))),
    );
    for (const { key } of keys) seen.add(key);
    const jumps = distances?.get(news.systemId);
    if (fresh.length === 0 || jumps === undefined || jumps > maxJumps) continue;
    const at = Math.max(...fresh.map((item) => item.at));
    // Killmail and intel news of one system make one alert: the newer of the two.
    if (at > (bySystem.get(news.systemId)?.at ?? 0)) bySystem.set(news.systemId, { ...news, at });
  }

  // Remember friendly or hidden raw reports too, but let new dangers in this frame alert first.
  for (const line of observedIntel ?? []) seen.add(intelKey(line));

  // A live kill outside the projection cannot become news on a later settings change.
  for (const link of liveKillLinks ?? []) seen.add(`kill ${link}`);

  const soundedAt = new Map(memory.soundedAt);
  const news = [...bySystem.values()]
    .sort((a, b) => a.at - b.at)
    .map((item): AlertNews => {
      const last = soundedAt.get(item.systemId);
      const sounds = last === undefined || now - last >= ALERT_COOLDOWN_MS;
      if (sounds) soundedAt.set(item.systemId, now);
      return { ...item, sounds };
    });
  return { memory: { seen, soundedAt }, news };
}
