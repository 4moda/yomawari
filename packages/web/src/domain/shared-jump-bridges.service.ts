type Pair = readonly [number, number];

/** The Ansiblex one character can use. `failed`: a link that is missing may still be usable. */
export interface PilotJumpBridges {
  readonly name: string;
  readonly status: "loading" | "ok" | "failed";
  readonly pairs: readonly Pair[];
}

/** An Ansiblex that not everyone is known to be able to use, with the names of who can. */
export interface PartialJumpBridge {
  readonly from: number;
  readonly to: number;
  readonly usable: readonly string[];
  readonly unusable: readonly string[];
  readonly unknown: readonly string[];
}

/**
 * The Ansiblex of several characters: those everyone can use, and the rest. What a list that is still
 * loading lacks does not count yet, so that nothing is marked for a moment only.
 */
export function shareJumpBridges(pilots: readonly PilotJumpBridges[]): {
  readonly everyone: readonly Pair[];
  readonly partial: readonly PartialJumpBridge[];
} {
  const keyed = pilots.map((pilot) => ({ ...pilot, keys: new Set(pilot.pairs.map(String)) }));
  const pairs = new Map(keyed.flatMap((pilot) => pilot.pairs.map((pair) => [String(pair), pair])));
  const everyone: Pair[] = [];
  const partial: PartialJumpBridge[] = [];
  for (const [key, pair] of pairs) {
    const without = keyed.filter(({ status, keys }) => status !== "loading" && !keys.has(key));
    if (without.length === 0) {
      everyone.push(pair);
      continue;
    }
    const names = (list: typeof keyed) => list.map(({ name }) => name);
    partial.push({
      from: pair[0],
      to: pair[1],
      usable: names(keyed.filter(({ keys }) => keys.has(key))),
      unusable: names(without.filter(({ status }) => status === "ok")),
      unknown: names(without.filter(({ status }) => status === "failed")),
    });
  }
  return { everyone, partial };
}
