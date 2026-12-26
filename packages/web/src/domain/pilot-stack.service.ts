import type { MapView } from "./universe-names.service";

/** Portraits whose systems are nearer to each other than this, in screen pixels, would overlap. */
const NEAR = 24;

/** A pilot's marker: above the system at (`x`, `y`), over `stackIndex` others. */
export interface StackedPilot<Pilot, System> {
  readonly pilot: Pilot;
  /** Where the pilot is. */
  readonly system: System;
  /** Where the marker stands: the pilot's system, or one so near that the two are hardly apart. */
  readonly at: System;
  readonly stackIndex: number;
}

/**
 * Puts pilots in one system, or in systems that are too close at this zoom, on top of each other,
 * so that every portrait and name can be read. A pilot whose system is not on the map is left out.
 */
export function stackPilots<
  Pilot extends { readonly systemId: number },
  System extends { readonly x: number; readonly y: number },
>(
  { k, unit }: Pick<MapView, "k" | "unit">,
  systems: ReadonlyMap<number, System>,
  pilots: readonly Pilot[],
): StackedPilot<Pilot, System>[] {
  const near = (a: number, b: number) => (Math.abs(a - b) * k) / unit < NEAR;
  const stacks: { readonly at: System; size: number }[] = [];
  return pilots.flatMap((pilot) => {
    const system = systems.get(pilot.systemId);
    if (system === undefined) return [];
    let stack =
      stacks.find(({ at }) => at === system) ??
      stacks.find(({ at }) => near(at.x, system.x) && near(at.y, system.y));
    if (stack === undefined) stacks.push((stack = { at: system, size: 0 }));
    stack.size += 1;
    return [{ pilot, system, at: stack.at, stackIndex: stack.size - 1 }];
  });
}
