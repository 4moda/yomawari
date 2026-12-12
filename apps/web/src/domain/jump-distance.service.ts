/**
 * How many jumps through stargates it takes from `from` to `to`; null when there is no way. The
 * user's Ansiblex jump bridges are not counted.
 */
export function jumpDistance(
  stargates: readonly { from: number; to: number }[],
  from: number,
  to: number,
): number | null {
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
  const seen = new Set([from]);
  let ring = [from];
  for (let jumps = 0; ring.length > 0; jumps += 1) {
    if (ring.includes(to)) return jumps;
    const further: number[] = [];
    for (const id of ring.flatMap((system) => next.get(system) ?? [])) {
      if (seen.has(id)) continue;
      seen.add(id);
      further.push(id);
    }
    ring = further;
  }
  return null;
}
