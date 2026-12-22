import { describe, expectTypeOf, it } from "vitest";
import type { OwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import type { TermsAcceptance } from "@yomawari/shared/domain/identity/terms-acceptance.entity";
import type { TermsAcceptanceRepository } from "./terms-acceptance-repository.port";

describe("TermsAcceptanceRepository", () => {
  it("gets, puts and deletes by ownerId only, asynchronously", () => {
    expectTypeOf<TermsAcceptanceRepository>().toEqualTypeOf<{
      get(ownerId: OwnerId): Promise<TermsAcceptance | null>;
      put(acceptance: TermsAcceptance): Promise<void>;
      delete(ownerId: OwnerId): Promise<void>;
    }>();
  });
});
