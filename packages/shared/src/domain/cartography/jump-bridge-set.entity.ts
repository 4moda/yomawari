import type { OwnerId } from "../shared-kernel/owner-id.value";
import { toSystemId, type SystemId } from "../shared-kernel/system-id.value";
import { createConnection, type Connection } from "./connection.value";
import type { JumpGraph } from "./jump-graph.service";
import { isWormholeSystemId, securityBandOf } from "./security-band.value";

/** Maximum number of Ansiblex jump bridges one owner may register. */
export const JUMP_BRIDGES_MAX = 200;

/** How long a successful ESI sync stays fresh. */
export const ANSIBLEX_SYNC_INTERVAL_MS = 60 * 60_000;

/** An unvalidated pair of system ids representing one two-way Ansiblex jump bridge. */
export interface JumpBridgePair {
  readonly from: number;
  readonly to: number;
}

/**
 * The Ansiblex jump bridges registered by one owner (aggregate JumpBridgeSet in
 * docs/domain/contexts.md). Each bridge is normalized with `from < to`, kind `"jumpBridge"`,
 * unique without regard to direction, and sorted by `from`, then `to`.
 */
export interface JumpBridgeSet {
  readonly ownerId: OwnerId;
  readonly bridges: readonly Connection[];
  /** UTC epoch milliseconds of the successful ESI sync that produced exactly this set. */
  readonly lastVerifiedSyncAtMs?: number;
}

export class DuplicateJumpBridgeError extends Error {
  override readonly name = "DuplicateJumpBridgeError";

  constructor(
    readonly from: SystemId,
    readonly to: SystemId,
  ) {
    super(`Duplicate jump bridge between systems ${String(from)} and ${String(to)}`);
  }
}

export class WormholeJumpBridgeError extends Error {
  override readonly name = "WormholeJumpBridgeError";

  constructor(readonly systemId: SystemId) {
    super(`System ${String(systemId)} is in wormhole space and cannot have an Ansiblex`);
  }
}

/** Empty JumpBridgeSet returned when an owner has not saved any jump bridges yet. */
export function emptyJumpBridgeSet(ownerId: OwnerId): JumpBridgeSet {
  return Object.freeze({ ownerId, bridges: Object.freeze([]) });
}

/** Whether an automatic ESI sync is due. A set that never had a successful sync is always due. */
export function isAnsiblexSyncDue(
  { lastVerifiedSyncAtMs }: Pick<JumpBridgeSet, "lastVerifiedSyncAtMs">,
  nowMs: number,
): boolean {
  return (
    lastVerifiedSyncAtMs === undefined || nowMs - lastVerifiedSyncAtMs >= ANSIBLEX_SYNC_INTERVAL_MS
  );
}

/**
 * Validates every invariant against the star map graph and builds a frozen JumpBridgeSet:
 * - at most JUMP_BRIDGES_MAX pairs (`RangeError`)
 * - valid positive integer system ids (`RangeError`)
 * - distinct ends (`SelfLoopError`)
 * - both ends exist in `graph` (`UnknownSystemError`)
 * - both ends are k-space systems, not wormhole (`WormholeJumpBridgeError`)
 * - no order-insensitive duplicates (`DuplicateJumpBridgeError`)
 * Normalized with `from < to`, kind `"jumpBridge"`, sorted deterministically by `from`, then `to`.
 */
export function createJumpBridgeSet(
  ownerId: OwnerId,
  pairs: readonly JumpBridgePair[],
  graph: JumpGraph,
  lastVerifiedSyncAtMs?: number,
): JumpBridgeSet {
  return buildJumpBridgeSet(
    ownerId,
    pairs,
    (id) => {
      const system = graph.system(id);
      if (securityBandOf(system) === "wormhole") {
        throw new WormholeJumpBridgeError(id);
      }
    },
    lastVerifiedSyncAtMs,
  );
}

/**
 * Rehydrates a persisted JumpBridgeSet without requiring a JumpGraph, enforcing all pure
 * invariants (count cap, valid k-space system ids, no self-loops, no duplicates, normalized sort).
 */
export function restoreJumpBridgeSet(
  ownerId: OwnerId,
  pairs: readonly JumpBridgePair[],
  lastVerifiedSyncAtMs?: number,
): JumpBridgeSet {
  return buildJumpBridgeSet(
    ownerId,
    pairs,
    (id) => {
      if (isWormholeSystemId(id)) {
        throw new WormholeJumpBridgeError(id);
      }
    },
    lastVerifiedSyncAtMs,
  );
}

function buildJumpBridgeSet(
  ownerId: OwnerId,
  pairs: readonly JumpBridgePair[],
  checkEnd: (id: SystemId) => void,
  lastVerifiedSyncAtMs: number | undefined,
): JumpBridgeSet {
  if (
    lastVerifiedSyncAtMs !== undefined &&
    (!Number.isSafeInteger(lastVerifiedSyncAtMs) ||
      lastVerifiedSyncAtMs <= 0 ||
      !Number.isFinite(new Date(lastVerifiedSyncAtMs).getTime()))
  ) {
    throw new RangeError("Invalid Ansiblex sync timestamp");
  }
  if (pairs.length > JUMP_BRIDGES_MAX) {
    throw new RangeError(
      `At most ${String(JUMP_BRIDGES_MAX)} jump bridges are allowed, got ${String(pairs.length)}`,
    );
  }

  const bridges: Connection[] = [];
  const seen = new Set<string>();
  for (const pair of pairs) {
    const rawFrom = toSystemId(pair.from);
    const rawTo = toSystemId(pair.to);
    const [from, to] = rawFrom < rawTo ? [rawFrom, rawTo] : [rawTo, rawFrom];
    const connection = createConnection(from, to, "jumpBridge");
    checkEnd(from);
    checkEnd(to);
    const key = `${String(from)}:${String(to)}`;
    if (seen.has(key)) {
      throw new DuplicateJumpBridgeError(from, to);
    }
    seen.add(key);
    bridges.push(connection);
  }

  bridges.sort((a, b) => a.from - b.from || a.to - b.to);
  return Object.freeze({
    ownerId,
    bridges: Object.freeze(bridges),
    ...(lastVerifiedSyncAtMs === undefined ? {} : { lastVerifiedSyncAtMs }),
  });
}
