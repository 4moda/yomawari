import { createToken } from "../../di/token";

export interface AllianceNames {
  readonly name: string;
  readonly ticker: string;
}

/** What one alliance is called (ESI). Implemented in infrastructure. */
export interface AllianceSource {
  fetchAlliance(allianceId: number): Promise<AllianceNames>;
}

export const ALLIANCE_SOURCE_TOKEN = createToken<AllianceSource>("diplomacy.AllianceSource");
