import { createToken } from "../../di/token";

/** Looks up what a report's ids stand for. Never rejects: what is not found is left out. */
export interface IntelDirectory {
  /** The corporation and alliance of characters. */
  affiliationsOf(characterIds: readonly number[]): Promise<ReadonlyMap<number, Affiliation>>;
  /** Names of ship types, corporations and alliances. */
  resolveNames(ids: readonly number[]): Promise<ReadonlyMap<number, string>>;
  /** The tickers known now, by corporation or alliance id; never waits for the others. */
  knownTickers(
    corporationIds: readonly number[],
    allianceIds: readonly number[],
  ): ReadonlyMap<number, string>;
  /** The group (ship class) of ship types. */
  resolveShipGroups(shipTypeIds: readonly number[]): Promise<ReadonlyMap<number, number>>;
}

export interface Affiliation {
  readonly corporationId: number;
  readonly allianceId: number | null;
}

export const INTEL_DIRECTORY_TOKEN = createToken<IntelDirectory>("intel.IntelDirectory");
