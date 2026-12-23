import { createToken } from "../../di/token";

/** The group (ship class) of a ship type id; killmails carry only the type. */
export interface ShipGroupSource {
  /** undefined: not a known ship (a structure, or a ship newer than the list). */
  get(shipTypeId: number): number | undefined;
}

export const SHIP_GROUP_SOURCE_TOKEN = createToken<ShipGroupSource>("activity.ShipGroupSource");
