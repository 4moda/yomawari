import { createToken } from "../../di/token";

/**
 * Looks up the in-game names of ids (ship types, characters, corporations, alliances). Never
 * rejects: an id it cannot name is left out of the map. If cancelled, returns names known so far.
 */
export interface EntityNameSource {
  resolveNames(ids: readonly number[], signal?: AbortSignal): Promise<ReadonlyMap<number, string>>;
}

export const ENTITY_NAME_SOURCE_TOKEN = createToken<EntityNameSource>("activity.EntityNameSource");
