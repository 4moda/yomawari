/** Default duration a gang stays active without new sightings (2 hours). */
export const DEFAULT_GANG_MEMORY_WINDOW_MS = 2 * 60 * 60 * 1000;

/** Default minimum number of linked pilots required to form a gang. */
export const DEFAULT_GANG_MIN_MEMBERS = 3;

/** Lower bound for `minMembers`: a gang must connect at least two pilots. */
export const GANG_MIN_MEMBERS_FLOOR = 2;

/** Detection policy for gangs (value GangPolicy in docs/domain/gang-rules.md). */
export interface GangPolicy {
  readonly memoryWindowMs: number;
  readonly minMembers: number;
}

/** Validates and returns a frozen `GangPolicy`, filling omitted fields with defaults. */
export function createGangPolicy(input: Partial<GangPolicy> = {}): GangPolicy {
  const memoryWindowMs = input.memoryWindowMs ?? DEFAULT_GANG_MEMORY_WINDOW_MS;
  const minMembers = input.minMembers ?? DEFAULT_GANG_MIN_MEMBERS;

  if (!Number.isSafeInteger(memoryWindowMs) || memoryWindowMs <= 0) {
    throw new RangeError(
      `memoryWindowMs must be a positive integer, got ${String(memoryWindowMs)}`,
    );
  }
  if (!Number.isSafeInteger(minMembers) || minMembers < GANG_MIN_MEMBERS_FLOOR) {
    throw new RangeError(
      `minMembers must be an integer >= ${String(GANG_MIN_MEMBERS_FLOOR)}, got ${String(minMembers)}`,
    );
  }

  return Object.freeze({ memoryWindowMs, minMembers });
}

/** Frozen default `GangPolicy` (2-hour memory window, minimum 3 members). */
export const DEFAULT_GANG_POLICY: GangPolicy = createGangPolicy();
