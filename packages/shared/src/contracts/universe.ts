/**
 * The universe file, `data/universe.json` at the repository root: the whole static map made from
 * CCP's SDE by `sde:import`. The server and the web read the same file (ADR 0007).
 * Every array is sorted by id (stargates by `from`, then `to`).
 */

import type { SecurityBand } from "./map";

/**
 * Raise it when a change would break a reader of the file (a renamed, removed or retyped field)
 * or adds a field every reader needs (2: `securityBand`).
 */
export const UNIVERSE_FORMAT_VERSION = 2;

/** A 2D point; the unit is given on each field. */
export interface UniversePoint2D {
  readonly x: number;
  readonly y: number;
}

export interface UniverseRegion {
  readonly id: number;
  /** The SDE English name; never translated. */
  readonly name: string;
}

export interface UniverseConstellation {
  readonly id: number;
  /** The SDE English name; never translated. */
  readonly name: string;
  readonly regionId: number;
}

export interface UniverseSystem {
  readonly id: number;
  /** The SDE English name; never translated. */
  readonly name: string;
  readonly regionId: number;
  readonly constellationId: number;
  /** The raw SDE value, -1.0 to 1.0. */
  readonly securityStatus: number;
  /** The band by the server's domain rule (docs/domain/contexts.md), set once by `sde:import`. */
  readonly securityBand: SecurityBand;
  /** SDE `position`, in metres. */
  readonly position: UniversePoint2D & { readonly z: number };
  /** SDE `position2D` (the in-game 2D star map), in metres; y grows to the north. Null in J-space. */
  readonly position2D: UniversePoint2D | null;
  /**
   * The place in `universeMapBox`, to 0.1. Screen-ready: y grows downwards and north is up, the
   * aspect ratio is kept, and the map is centred in the box. Null when `position2D` is null.
   */
  readonly universeMap: UniversePoint2D | null;
}

/** A two-way stargate connection, listed once per pair, `from` < `to`. */
export interface UniverseStargate {
  readonly from: number;
  readonly to: number;
}

export interface UniverseFile {
  readonly formatVersion: typeof UNIVERSE_FORMAT_VERSION;
  /** The SDE build the file was made from. `releaseDate` is ISO 8601 (UTC). */
  readonly sde: { readonly buildNumber: number; readonly releaseDate: string };
  /** The logical box of `universeMap`; use it as the SVG `viewBox` ("0 0 width height"). */
  readonly universeMapBox: { readonly width: number; readonly height: number };
  /** Only regions and constellations with a system in `systems`. */
  readonly regions: readonly UniverseRegion[];
  readonly constellations: readonly UniverseConstellation[];
  readonly systems: readonly UniverseSystem[];
  readonly stargates: readonly UniverseStargate[];
}
