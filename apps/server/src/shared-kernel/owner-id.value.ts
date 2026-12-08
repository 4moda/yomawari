import type { CharacterId } from "./character-id.value";

const OWNER_ID_PATTERN = /^[a-z]+:[^\s]+$/;
const CONTROL_CHAR = /\p{Cc}/u;

/**
 * Key of the owner of user-scoped data (such as Settings or JumpBridgeSet). Currently
 * `character:<CharacterId>`, designed so a future multi-character account or group can move to
 * `account:<id>` or `group:<id>` without changing the repository shape.
 */
export type OwnerId = string & { readonly __brand: "OwnerId" };

/** Key for a single EVE character. */
export function ownerIdForCharacter(characterId: CharacterId): OwnerId {
  return `character:${String(characterId)}` as OwnerId;
}

/** Parses a persisted owner key (`<kind>:<id>`). Throws a RangeError if malformed. */
export function toOwnerId(raw: string): OwnerId {
  if (!OWNER_ID_PATTERN.test(raw) || CONTROL_CHAR.test(raw)) {
    throw new RangeError(`Invalid owner id: ${JSON.stringify(raw)}`);
  }
  return raw as OwnerId;
}
