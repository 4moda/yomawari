import { createToken } from "../../di/token";
import type { OwnerId } from "@yomawari/domain/shared-kernel/owner-id.value";
import type { GangIntel } from "@yomawari/domain/threat/intel-observation.service";

/**
 * The sightings of one owner's own intel, without coupling `threat/` to `intel/`. There is no way
 * to ask for anybody else's: intel is readable only by its owner. Never rejects.
 */
export interface GangIntelSource {
  fetchIntel(ownerId: OwnerId): Promise<readonly GangIntel[]>;
}

export const GANG_INTEL_SOURCE_TOKEN = createToken<GangIntelSource>("threat.GangIntelSource");
