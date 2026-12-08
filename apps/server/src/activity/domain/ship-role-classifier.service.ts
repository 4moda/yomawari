import type { ShipRole } from "./ship-role.value";

/** Extra signals beyond the hull's SDE group that refine classification. */
export interface ShipRoleClassifyOptions {
  /** True when the ship is fitted with a cynosural field generator. */
  readonly hasCyno?: boolean;
}

/**
 * EVE SDE ship group IDs (categoryID 6) mapped to tactical roles.
 * Unlisted groups (e.g. Capsule 29, Shuttle 31, Corvette 237) fall back to `"unknown"`.
 */
const GROUP_TO_ROLE: ReadonlyMap<number, ShipRole> = new Map<number, ShipRole>([
  // Tackle / specialist hunters
  [541, "interdictor"], // Interdictor
  [894, "heavyInterdictor"], // Heavy Interdiction Cruiser
  [898, "blackOps"], // Black Ops

  // Capitals
  [30, "capital"], // Titan
  [485, "capital"], // Dreadnought
  [547, "capital"], // Carrier
  [659, "capital"], // Supercarrier
  [1538, "capital"], // Force Auxiliary
  [4594, "capital"], // Lancer Dreadnought

  // Explorers
  [830, "explorer"], // Covert Ops
  [1022, "explorer"], // Prototype Exploration Ship

  // Miners
  [463, "miner"], // Mining Barge
  [543, "miner"], // Exhumer
  [1283, "miner"], // Expedition Frigate

  // Industrials / haulers / mining support
  [28, "industrial"], // Industrial (Hauler)
  [380, "industrial"], // Deep Space Transport
  [513, "industrial"], // Freighter
  [883, "industrial"], // Capital Industrial Ship
  [902, "industrial"], // Jump Freighter
  [941, "industrial"], // Industrial Command Ship
  [1202, "industrial"], // Blockade Runner

  // General combat hulls
  [25, "combat"], // Frigate
  [26, "combat"], // Cruiser
  [27, "combat"], // Battleship
  [324, "combat"], // Assault Frigate
  [358, "combat"], // Heavy Assault Cruiser
  [381, "combat"], // Elite Battleship
  [419, "combat"], // Combat Battlecruiser
  [420, "combat"], // Destroyer
  [540, "combat"], // Command Ship
  [831, "combat"], // Interceptor
  [832, "combat"], // Logistics
  [833, "combat"], // Force Recon Ship
  [834, "combat"], // Stealth Bomber
  [893, "combat"], // Electronic Attack Ship
  [900, "combat"], // Marauder
  [906, "combat"], // Combat Recon Ship
  [963, "combat"], // Strategic Cruiser
  [1201, "combat"], // Attack Battlecruiser
  [1305, "combat"], // Tactical Destroyer
  [1527, "combat"], // Logistics Frigate
  [1534, "combat"], // Command Destroyer
  [1972, "combat"], // Flag Cruiser
]);

/**
 * Classifies an EVE SDE ship group ID into a `ShipRole` (domain service `ShipRoleClassifier` in
 * docs/domain/contexts.md). `options.hasCyno` overrides hull group classification.
 */
export function classifyShipRole(groupId: number, options?: ShipRoleClassifyOptions): ShipRole {
  if (options?.hasCyno === true) {
    return "cyno";
  }
  if (!Number.isSafeInteger(groupId) || groupId <= 0) {
    return "unknown";
  }
  return GROUP_TO_ROLE.get(groupId) ?? "unknown";
}
