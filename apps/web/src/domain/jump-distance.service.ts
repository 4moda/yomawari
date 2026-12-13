/**
 * The jumps through stargates from `from` to every system that can be reached from it (`from`
 * itself is 0). The user's Ansiblex jump bridges are not counted.
 */
export function jumpDistances(
  stargates: readonly { from: number; to: number }[],
  from: number,
): Map<number, number> {
  const next = new Map<number, number[]>();
  for (const gate of stargates) {
    for (const [a, b] of [
      [gate.from, gate.to],
      [gate.to, gate.from],
    ] as const) {
      const list = next.get(a);
      if (list === undefined) next.set(a, [b]);
      else list.push(b);
    }
  }
  // Breadth first: one ring of systems per jump.
  const distances = new Map([[from, 0]]);
  let ring = [from];
  for (let jumps = 1; ring.length > 0; jumps += 1) {
    const further: number[] = [];
    for (const id of ring.flatMap((system) => next.get(system) ?? [])) {
      if (distances.has(id)) continue;
      distances.set(id, jumps);
      further.push(id);
    }
    ring = further;
  }
  return distances;
}

/** How many jumps it takes from `from` to `to` (`jumpDistances`); null when there is no way. */
export function jumpDistance(
  stargates: readonly { from: number; to: number }[],
  from: number,
  to: number,
): number | null {
  return jumpDistances(stargates, from).get(to) ?? null;
}
