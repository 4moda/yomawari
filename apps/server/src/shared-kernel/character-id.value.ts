/** The id of an EVE character, as ESI and EVE SSO give it. Branded so it cannot be mixed up. */
export type CharacterId = number & { readonly __brand: "CharacterId" };

/** Throws a RangeError unless the value is a positive integer. */
export function toCharacterId(value: number): CharacterId {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`A character id must be a positive integer, got ${String(value)}`);
  }
  return value as CharacterId;
}
