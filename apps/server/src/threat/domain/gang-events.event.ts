import type { SystemId } from "../../shared-kernel/system-id.value";
import type { Gang } from "./gang.entity";

/** Domain event emitted when a gang is newly detected or sighted again. */
export interface GangSighted {
  readonly type: "GangSighted";
  readonly gang: Gang;
  readonly observedAt: Date;
}

/** Domain event emitted when a tracked gang is sighted in a different solar system. */
export interface GangMoved {
  readonly type: "GangMoved";
  readonly gang: Gang;
  readonly fromSystemId: SystemId;
  readonly toSystemId: SystemId;
  readonly observedAt: Date;
}

/** Domain event emitted when a previously tracked gang passes its memory window. */
export interface GangExpired {
  readonly type: "GangExpired";
  readonly gang: Gang;
  readonly expiredAt: Date;
}

export type GangEvent = GangSighted | GangMoved | GangExpired;

/** Creates a frozen `GangSighted` event with a cloned timestamp. */
export function createGangSighted(gang: Gang, observedAt: Date): GangSighted {
  return Object.freeze({
    type: "GangSighted",
    gang,
    observedAt: cloneValidDate(observedAt, "observedAt"),
  });
}

/** Creates a frozen `GangMoved` event with a cloned timestamp. */
export function createGangMoved(
  gang: Gang,
  fromSystemId: SystemId,
  toSystemId: SystemId,
  observedAt: Date,
): GangMoved {
  return Object.freeze({
    type: "GangMoved",
    gang,
    fromSystemId,
    toSystemId,
    observedAt: cloneValidDate(observedAt, "observedAt"),
  });
}

/** Creates a frozen `GangExpired` event with a cloned timestamp. */
export function createGangExpired(gang: Gang, expiredAt: Date): GangExpired {
  return Object.freeze({
    type: "GangExpired",
    gang,
    expiredAt: cloneValidDate(expiredAt, "expiredAt"),
  });
}

function cloneValidDate(date: Date, label: string): Date {
  if (!Number.isFinite(date.getTime())) {
    throw new RangeError(`${label} must be a valid Date`);
  }
  return new Date(date.getTime());
}
