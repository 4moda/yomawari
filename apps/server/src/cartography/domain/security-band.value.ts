import type { SolarSystem } from "./solar-system.entity";

export type SecurityBand = "high" | "low" | "null" | "wormhole";

/** J-space (wormhole) system ids in the SDE, Thera included. */
const WORMHOLE_IDS = { first: 31000000, last: 31999999 };

/**
 * The band of a system, by the rules in docs/domain/contexts.md. The game shows the security status
 * rounded to one decimal, so 0.45 shows as 0.5 (high), and anything above 0.0 shows as at least 0.1
 * (low). Only 0.0 and below is null.
 */
export function securityBandOf(system: Pick<SolarSystem, "id" | "securityStatus">): SecurityBand {
  if (system.id >= WORMHOLE_IDS.first && system.id <= WORMHOLE_IDS.last) return "wormhole";
  if (system.securityStatus >= 0.45) return "high";
  if (system.securityStatus > 0) return "low";
  return "null";
}
