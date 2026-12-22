import { toSystemId } from "../shared-kernel/system-id.value";
import { createConnection } from "./connection.value";
import type { JumpBridgePair } from "./jump-bridge-set.entity";
import type { JumpGraph } from "./jump-graph.service";

/** Separator used between the origin and destination system names in an Ansiblex structure name. */
const ANSIBLEX_NAME_SEPARATOR = " » ";
/** Optional suffix separator that precedes a free-form beacon/label after the destination name. */
const ANSIBLEX_LABEL_SEPARATOR = " - ";

/** A structure returned by an Ansiblex source, before star-map verification. */
export interface AnsiblexCandidate {
  readonly systemId: number;
  readonly name: string;
}

/** The origin and destination system names extracted from an Ansiblex structure name. */
export interface ParsedAnsiblexName {
  readonly originName: string;
  readonly destinationName: string;
}

export type AnsiblexCandidateErrorReason =
  "malformedName" | "originMismatch" | "unknownDestination";

export class InvalidAnsiblexCandidateError extends Error {
  override readonly name = "InvalidAnsiblexCandidateError";

  constructor(
    readonly reason: AnsiblexCandidateErrorReason,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Splits an Ansiblex structure name of the form `Origin » Destination` or
 * `Origin » Destination - Label`. Returns `null` when the format is invalid.
 */
export function parseAnsiblexStructureName(name: string): ParsedAnsiblexName | null {
  const halves = name.split(ANSIBLEX_NAME_SEPARATOR);
  if (halves.length !== 2) return null;
  const originName = halves[0]?.trim() ?? "";
  const destinationName = halves[1]?.split(ANSIBLEX_LABEL_SEPARATOR, 1)[0]?.trim() ?? "";
  if (originName.length === 0 || destinationName.length === 0) return null;
  return { originName, destinationName };
}

/**
 * Validates Ansiblex structure candidates against the star map and collapses reverse/duplicate
 * directions into unique normalized `JumpBridgePair` values (`from < to`).
 *
 * Set-level invariants (count cap, wormhole rejection, sync timestamp validation, deterministic
 * sorting) stay in `createJumpBridgeSet`.
 *
 * Throws:
 * - `RangeError` for an invalid origin system id (`toSystemId`)
 * - `UnknownSystemError` for an origin system id missing from `graph`
 * - `InvalidAnsiblexCandidateError` for malformed names, origin mismatch, or unknown destination
 * - `SelfLoopError` when origin and destination resolve to the same system
 */
export function resolveAnsiblexPairs(
  candidates: readonly AnsiblexCandidate[],
  graph: JumpGraph,
): readonly JumpBridgePair[] {
  if (candidates.length === 0) return [];
  const systemsByName = new Map(graph.systems().map(({ id, name }) => [name.toLowerCase(), id]));
  const pairs = new Map<string, JumpBridgePair>();

  for (const { name, systemId } of candidates) {
    const parsed = parseAnsiblexStructureName(name);
    if (parsed === null) {
      throw new InvalidAnsiblexCandidateError(
        "malformedName",
        "Unverified Ansiblex structure name",
      );
    }

    const origin = graph.system(toSystemId(systemId));
    if (parsed.originName.toLowerCase() !== origin.name.toLowerCase()) {
      throw new InvalidAnsiblexCandidateError(
        "originMismatch",
        "Unverified Ansiblex origin system",
      );
    }

    const to = systemsByName.get(parsed.destinationName.toLowerCase());
    if (to === undefined) {
      throw new InvalidAnsiblexCandidateError(
        "unknownDestination",
        "Unverified Ansiblex destination system",
      );
    }

    const [from, end] = origin.id < to ? [origin.id, to] : [to, origin.id];
    const connection = createConnection(from, end, "jumpBridge");
    pairs.set(`${String(connection.from)}:${String(connection.to)}`, {
      from: connection.from,
      to: connection.to,
    });
  }

  return [...pairs.values()];
}
