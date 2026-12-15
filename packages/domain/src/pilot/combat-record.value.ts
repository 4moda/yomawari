/** Unvalidated combat statistics for a pilot. */
export interface CombatRecordInput {
  readonly kills: number;
  readonly losses: number;
  readonly recentKillCount72h: number;
}

/**
 * Aggregated PvP combat history for a pilot (value CombatRecord in docs/domain/contexts.md).
 * Every count is a non-negative integer; immutable once created.
 */
export interface CombatRecord {
  readonly kills: number;
  readonly losses: number;
  readonly recentKillCount72h: number;
}

/** Validates non-negative integer counts and returns a frozen `CombatRecord`. */
export function createCombatRecord(input: CombatRecordInput): CombatRecord {
  return Object.freeze({
    kills: nonNegativeInt("kills", input.kills),
    losses: nonNegativeInt("losses", input.losses),
    recentKillCount72h: nonNegativeInt("recentKillCount72h", input.recentKillCount72h),
  });
}

function nonNegativeInt(name: string, value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative integer, got ${String(value)}`);
  }
  return value;
}
