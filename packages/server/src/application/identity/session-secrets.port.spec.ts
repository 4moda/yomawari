import { describe, expectTypeOf, it } from "vitest";
import type { SessionId } from "@yomawari/shared/domain/identity/session.entity";
import type { SessionSecrets } from "./session-secrets.port";

describe("SessionSecrets", () => {
  it("makes secrets and turns one into a session key", () => {
    expectTypeOf<SessionSecrets["newSecret"]>().toEqualTypeOf<() => string>();
    expectTypeOf<SessionSecrets["idOf"]>().toEqualTypeOf<(secret: string) => SessionId>();
  });
});
