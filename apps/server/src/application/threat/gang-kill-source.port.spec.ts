import { describe, expect, expectTypeOf, it } from "vitest";
import type { SystemId } from "../../shared-kernel/system-id.value";
import type { GangObservation } from "../../domain/threat/gang-detector.service";
import {
  GANG_KILL_SOURCE_TOKEN,
  THREAT_SYSTEM_NAME_LOOKUP_TOKEN,
  type GangKillSource,
  type SystemNameLookup,
} from "./gang-kill-source.port";

describe("GangKillSource & SystemNameLookup", () => {
  it("define the threat application ports and expose DI tokens", () => {
    expectTypeOf<GangKillSource["fetchKillObservations"]>().toEqualTypeOf<
      (since: Date) => Promise<readonly GangObservation[]>
    >();
    expectTypeOf<SystemNameLookup["findSystemName"]>().toEqualTypeOf<
      (systemId: SystemId) => string | null
    >();
    expect(typeof GANG_KILL_SOURCE_TOKEN).toBe("symbol");
    expect(typeof THREAT_SYSTEM_NAME_LOOKUP_TOKEN).toBe("symbol");
  });
});
