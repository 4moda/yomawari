import { describe, expectTypeOf, it } from "vitest";
import type { OwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import type { Settings } from "@yomawari/shared/domain/identity/settings.entity";
import type { SettingsRepository } from "./settings-repository.port";

describe("SettingsRepository", () => {
  it("gets, puts and deletes by ownerId only, asynchronously", () => {
    expectTypeOf<SettingsRepository["get"]>().toEqualTypeOf<
      (ownerId: OwnerId) => Promise<Settings | null>
    >();
    expectTypeOf<SettingsRepository["put"]>().toEqualTypeOf<
      (settings: Settings) => Promise<void>
    >();
    expectTypeOf<SettingsRepository["delete"]>().toEqualTypeOf<
      (ownerId: OwnerId) => Promise<void>
    >();
  });
});
