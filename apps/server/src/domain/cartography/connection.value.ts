import type { SystemId } from "../../shared-kernel/system-id.value";

/** `stargate` comes from the SDE; `jumpBridge` is an Ansiblex that a user or group registered. */
export type ConnectionKind = "stargate" | "jumpBridge";

/** A two-way jump between two different systems. The order of the ends does not matter. */
export interface Connection {
  readonly from: SystemId;
  readonly to: SystemId;
  readonly kind: ConnectionKind;
}

/** One jump to a neighbouring system, and the kind of connection used for it. */
export interface Hop {
  readonly to: SystemId;
  readonly kind: ConnectionKind;
}

export class SelfLoopError extends Error {
  override readonly name = "SelfLoopError";
}

/** Throws a SelfLoopError when both ends are the same system. */
export function createConnection(from: SystemId, to: SystemId, kind: ConnectionKind): Connection {
  if (from === to) {
    throw new SelfLoopError(`A ${kind} cannot connect system ${String(from)} to itself`);
  }
  return Object.freeze({ from, to, kind });
}
