import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type { SystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";

/** ESI scope for reading where a character is. */
export const ESI_SCOPE_READ_LOCATION = "esi-location.read_location.v1";

/** Reads the solar system a character is in from an external source (ESI). */
export interface LocationSource {
  fetchSystemId(characterId: CharacterId, accessToken: string): Promise<SystemId>;
}

export const LOCATION_SOURCE_TOKEN = createToken<LocationSource>("location.LocationSource");
