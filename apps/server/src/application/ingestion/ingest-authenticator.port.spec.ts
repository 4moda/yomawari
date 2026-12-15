import { describe, expectTypeOf, it } from "vitest";
import type { CharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import type {
  IngestAuthenticator,
  IngestCredentials,
  IngestSender,
} from "./ingest-authenticator.port";

describe("IngestAuthenticator", () => {
  it("turns credentials into a sender, or null", () => {
    expectTypeOf<IngestAuthenticator["authenticate"]>().toEqualTypeOf<
      (credentials: IngestCredentials) => Promise<IngestSender | null>
    >();
    expectTypeOf<IngestSender["characterId"]>().toEqualTypeOf<CharacterId>();
  });
});
