import { describe, expectTypeOf, it } from "vitest";
import type { Session, SessionId } from "@yomawari/domain/identity/session.entity";
import type { SessionRepository } from "./session-repository.port";

describe("SessionRepository", () => {
  it("gets, puts and deletes by key only, asynchronously", () => {
    expectTypeOf<SessionRepository["get"]>().toEqualTypeOf<
      (id: SessionId) => Promise<Session | null>
    >();
    expectTypeOf<SessionRepository["put"]>().toEqualTypeOf<(session: Session) => Promise<void>>();
    expectTypeOf<SessionRepository["delete"]>().toEqualTypeOf<(id: SessionId) => Promise<void>>();
  });
});
