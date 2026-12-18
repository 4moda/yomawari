/** The SDE id of a solar system (`solarSystemID`). Branded so it cannot be mixed up with other ids. */
export type SystemId = number & { readonly __brand: "SystemId" };

/** Throws a RangeError unless the value is a positive integer. */
export function toSystemId(value: number): SystemId {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`A system id must be a positive integer, got ${String(value)}`);
  }
  return value as SystemId;
}
