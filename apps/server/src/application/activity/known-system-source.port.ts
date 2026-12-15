import { createToken } from "../../di/token";
import type { SystemId } from "@yomawari/domain/shared-kernel/system-id.value";

/** Which solar systems exist: those of the star map. */
export interface KnownSystemSource {
  has(systemId: SystemId): boolean;
}

export const KNOWN_SYSTEM_SOURCE_TOKEN = createToken<KnownSystemSource>(
  "activity.KnownSystemSource",
);
