import { createToken } from "../../di/token";

/** The names and tickers of corporations and alliances, by id (the two never share one). */
export interface LocalAffiliations {
  readonly names: ReadonlyMap<number, string>;
  readonly tickers: ReadonlyMap<number, string>;
}

/** Whom the pilots fly with, without coupling `local/` to `activity/`. */
export interface LocalAffiliationSource {
  /** Never rejects: what cannot be read is left out. */
  affiliationsOf(
    corporationIds: readonly number[],
    allianceIds: readonly number[],
  ): Promise<LocalAffiliations>;
}

export const LOCAL_AFFILIATION_SOURCE_TOKEN = createToken<LocalAffiliationSource>(
  "local.LocalAffiliationSource",
);
