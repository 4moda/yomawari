import { expectTypeOf, it } from "vitest";
import type { OwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import type { CharacterOwnerRepository } from "./character-owner-repository.port";

it("gets, puts and deletes by ownerId only, asynchronously", () => {
  expectTypeOf<CharacterOwnerRepository>().toEqualTypeOf<{
    get(ownerId: OwnerId): Promise<string | null>;
    put(ownerId: OwnerId, ownerHash: string): Promise<void>;
    delete(ownerId: OwnerId): Promise<void>;
  }>();
});
