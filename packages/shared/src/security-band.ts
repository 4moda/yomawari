import type { SecurityBand } from "./map";

/** J-space (wormhole) system ids in the SDE, Thera included. */
const WORMHOLE_IDS = { first: 31000000, last: 31999999 };

/** Whether an SDE system id is in J-space (wormhole space, Thera included). */
export function isWormholeSystemId(id: number): boolean {
  return id >= WORMHOLE_IDS.first && id <= WORMHOLE_IDS.last;
}

/**
 * The band of a system, by the rules in docs/domain/contexts.md, applied to the raw SDE security
 * status s: high when s >= 0.45, low when 0.0 < s < 0.45, null when s <= 0.0. (The game shows 0.45
 * as 0.5 and 0.0 < s < 0.05 as 0.1, so the bands match what players see.)
 * It lives here, not in a domain, because the server and the web both colour systems by it.
 *
 * The displayed number is formatted outside the domain: 0 < s < 0.05 shows as 0.1 and -0.0 is never
 * shown, so a plain `toFixed(1)` is wrong.
 */
export function securityBandOf(id: number, securityStatus: number): SecurityBand {
  if (isWormholeSystemId(id)) return "wormhole";
  if (securityStatus >= 0.45) return "high";
  if (securityStatus > 0) return "low";
  return "null";
}
