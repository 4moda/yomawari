import { describe, expect, expectTypeOf, it } from "vitest";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type { SystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import {
  ESI_SCOPE_READ_LOCATION,
  LOCATION_SOURCE_TOKEN,
  type LocationSource,
} from "./location-source.port";

describe("LocationSource", () => {
  it("defines the ESI location scope, port method, and DI token", () => {
    expect(ESI_SCOPE_READ_LOCATION).toBe("esi-location.read_location.v1");
    expectTypeOf<LocationSource["fetchSystemId"]>().toEqualTypeOf<
      (characterId: CharacterId, accessToken: string) => Promise<SystemId>
    >();
    expect(typeof LOCATION_SOURCE_TOKEN).toBe("symbol");
  });
});
