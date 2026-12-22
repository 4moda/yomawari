import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";

export const ANSIBLEX_SCOPES = [
  "esi-search.search_structures.v1",
  "esi-universe.read_structures.v1",
] as const;

export interface AnsiblexStructure {
  readonly systemId: number;
  readonly name: string;
}

export interface AnsiblexSource {
  find(characterId: CharacterId, accessToken: string): Promise<readonly AnsiblexStructure[]>;
}

/** The step of a sync that failed. Safe to log, unlike the ESI answer behind it. */
export type AnsiblexStage = "search" | "structure" | "affiliation" | "sovereignty";

export class AnsiblexSourceError extends Error {
  override readonly name = "AnsiblexSourceError";

  /** `reason` is a short code such as `http_404` or `timeout`, never an ID or an ESI message. */
  constructor(
    readonly stage: AnsiblexStage,
    readonly reason: string,
  ) {
    super("Ansiblex data unavailable");
  }
}

/** Who holds each system. The composition backs it with Diplomacy's one shared source. */
export interface AnsiblexSovereigntySource {
  fetchSovereigntyMap(): Promise<
    readonly { readonly systemId: number; readonly allianceId: number | null }[]
  >;
}

export const ANSIBLEX_SOVEREIGNTY_SOURCE_TOKEN = createToken<AnsiblexSovereigntySource>(
  "cartography.AnsiblexSovereigntySource",
);

export const ANSIBLEX_SOURCE_TOKEN = createToken<AnsiblexSource>("cartography.AnsiblexSource");
