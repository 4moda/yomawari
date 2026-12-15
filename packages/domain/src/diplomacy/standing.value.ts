/** The lowest and highest Standing (the in-game scale). */
export const STANDING_MIN = -10;
export const STANDING_MAX = 10;

/** A contact's standing towards a target: a finite number from STANDING_MIN to STANDING_MAX. */
export type Standing = number & { readonly __brand: "Standing" };

/** Where a contact list comes from: the player's own, their corporation's or their alliance's. */
export type StandingSource = "character" | "corporation" | "alliance";

export type Relation = "friendly" | "neutral" | "hostile";

/**
 * A relation with the hostile one split in two, as EVE's two hostile standings: "terrible" below
 * BAD_STANDING_FLOOR (-10), "bad" from there up to 0 (-5). The kill labels are told apart by it.
 */
export type StandingBand = "friendly" | "neutral" | "bad" | "terrible";

const BAD_STANDING_FLOOR = -5;

/** Throws a RangeError unless the value is a finite number from STANDING_MIN to STANDING_MAX. */
export function createStanding(value: number): Standing {
  if (!Number.isFinite(value) || value < STANDING_MIN || value > STANDING_MAX) {
    throw new RangeError(
      `A standing must be a finite number from ${String(STANDING_MIN)} to ${String(STANDING_MAX)}, got ${String(value)}`,
    );
  }
  return value as Standing;
}

/** friendly when the standing is above 0, neutral at 0, else bad or terrible (below -5). */
export function bandOfStanding(standing: Standing): StandingBand {
  if (standing > 0) return "friendly";
  if (standing === 0) return "neutral";
  return standing < BAD_STANDING_FLOOR ? "terrible" : "bad";
}

export function relationOfBand(band: StandingBand): Relation {
  return band === "bad" || band === "terrible" ? "hostile" : band;
}

/** friendly when the standing is above 0, hostile when below 0, neutral at 0. */
export function relationOfStanding(standing: Standing): Relation {
  return relationOfBand(bandOfStanding(standing));
}
