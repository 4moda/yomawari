import type { Killmail } from "./killmail.entity";

/** Domain event emitted when a killmail is observed (event KillmailObserved in docs/domain/contexts.md). */
export interface KillmailObserved {
  readonly killmail: Killmail;
  readonly observedAt: Date;
}

/** Creates a frozen `KillmailObserved` event with a cloned `observedAt` timestamp. */
export function createKillmailObserved(killmail: Killmail, observedAt: Date): KillmailObserved {
  if (!Number.isFinite(observedAt.getTime())) {
    throw new RangeError("observedAt must be a valid Date");
  }
  return Object.freeze({
    killmail,
    observedAt: new Date(observedAt.getTime()),
  });
}
