import type { SystemId } from "../../shared-kernel/system-id.value";

/** SDE `position` (metres, 3D). */
export interface Position {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** SDE `position2D`: the layout of the in-game 2D star map. */
export interface Position2D {
  readonly x: number;
  readonly y: number;
}

/** A solar system as read from the SDE. It never changes. */
export interface SolarSystem {
  readonly id: SystemId;
  /** The SDE English name. Game names are never translated. */
  readonly name: string;
  /** SDE `securityStatus`, from -1.0 to 1.0. */
  readonly securityStatus: number;
  readonly regionId: number;
  readonly constellationId: number;
  readonly position: Position;
  /** null for J-space systems: the SDE gives them no place on the 2D star map. */
  readonly position2D: Position2D | null;
}

export class InvalidSolarSystemError extends Error {
  override readonly name = "InvalidSolarSystemError";
}

/** Checks the values and returns a frozen copy. */
export function createSolarSystem(props: SolarSystem): SolarSystem {
  if (props.name.trim() === "") {
    throw new InvalidSolarSystemError(`System ${String(props.id)} has no name`);
  }
  if (!(props.securityStatus >= -1 && props.securityStatus <= 1)) {
    throw new InvalidSolarSystemError(
      `System ${props.name} has security status ${String(props.securityStatus)}, outside -1.0 to 1.0`,
    );
  }
  return Object.freeze({
    ...props,
    position: Object.freeze({ ...props.position }),
    position2D: props.position2D === null ? null : Object.freeze({ ...props.position2D }),
  });
}
