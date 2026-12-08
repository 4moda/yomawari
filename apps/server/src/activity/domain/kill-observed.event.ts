import type { Killmail } from "./killmail.entity";

/** Domain event emitted when a killmail is observed (event KillObserved in docs/domain/contexts.md). */
export interface KillObserved {
  readonly killmail: Killmail;
  readonly observedAt: Date;
}

/** Creates a frozen `KillObserved` event with a cloned `observedAt` timestamp. */
export function createKillObserved(killmail: Killmail, observedAt: Date): KillObserved {
  if (!Number.isFinite(observedAt.getTime())) {
    throw new RangeError("observedAt must be a valid Date");
  }
  return Object.freeze({
    killmail,
    observedAt: new Date(observedAt.getTime()),
  });
}
