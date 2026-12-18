/**
 * Path of the active threat gangs endpoint.
 * GET returns currently active gangs detected within the memory window, sorted by `lastSeenAt`
 * descending. They come from killmails; with an active session also from that character's own
 * intel, and without that character's friends as members. Errors: ApiErrorResponse (api-error.ts); `unavailable` while the server has no
 * killmail data (an empty list means no gangs were seen).
 */
export const THREAT_GANGS_PATH = "/api/threats/gangs";

/** High-threat ship capabilities observed within a gang. */
export type GangCapability = "interdictor" | "heavyInterdictor" | "blackOps" | "cyno" | "capital";

/** Origin of a gang sighting. */
export type GangSightingSource = "killmail" | "intel" | "local";

/** Single sighting of a gang in a solar system. */
export interface GangSightingDto {
  readonly systemId: number;
  readonly systemName: string | null;
  /** UTC ISO 8601 timestamp when the sighting occurred. */
  readonly observedAt: string;
  readonly source: GangSightingSource;
}

/** Active gang summary returned by `GET /api/threats/gangs`. */
export interface GangDto {
  readonly id: string;
  readonly memberCount: number;
  readonly memberIds: readonly number[];
  readonly lastSystemId: number;
  readonly lastSystemName: string | null;
  /** UTC ISO 8601 timestamp of the most recent sighting. */
  readonly lastSeenAt: string;
  /** Where that sighting is from: "intel" is what a channel said, not a record. */
  readonly lastSource: GangSightingSource;
  readonly capabilities: readonly GangCapability[];
  /** Linear decay from 1 (just seen) to 0 (expired). */
  readonly confidence: number;
  readonly sightings: readonly GangSightingDto[];
}

/** Body of `GET /api/threats/gangs`. */
export interface GangsResponse {
  readonly gangs: readonly GangDto[];
  /** UTC ISO 8601 timestamp when active gangs were evaluated. */
  readonly observedAt: string;
}
