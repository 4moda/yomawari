import { expectTypeOf, it } from "vitest";
import type { OwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import type { OwnedDataLifetime } from "./owned-data-lifetime.port";

it("extends by ownerId only, asynchronously", () => {
  expectTypeOf<OwnedDataLifetime>().toEqualTypeOf<{
    extend(ownerId: OwnerId): Promise<void>;
  }>();
});
