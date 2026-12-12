import { createToken } from "../../di/token";

/**
 * Looks up the group (ship class) of ship type ids; killmails carry only the type. Never rejects:
 * a type it cannot look up is left out of the map.
 */
export interface ShipGroupSource {
  resolveShipGroups(shipTypeIds: readonly number[]): Promise<ReadonlyMap<number, number>>;
}

export const SHIP_GROUP_SOURCE_TOKEN = createToken<ShipGroupSource>("activity.ShipGroupSource");
