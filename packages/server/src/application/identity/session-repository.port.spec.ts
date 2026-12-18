import { describe, expectTypeOf, it } from "vitest";
import type { Session, SessionId } from "@yomawari/shared/domain/identity/session.entity";
import type {
  ConditionalPutResult,
  SessionRepository,
  VersionedSession,
} from "./session-repository.port";

describe("SessionRepository", () => {
  it("gets, version-reads, puts, conditionally puts and deletes by key only, asynchronously", () => {
    expectTypeOf<SessionRepository["get"]>().toEqualTypeOf<
      (id: SessionId) => Promise<Session | null>
    >();
    expectTypeOf<SessionRepository["getVersioned"]>().toEqualTypeOf<
      (id: SessionId) => Promise<VersionedSession | null>
    >();
    expectTypeOf<SessionRepository["put"]>().toEqualTypeOf<(session: Session) => Promise<void>>();
    expectTypeOf<SessionRepository["putIfVersion"]>().toEqualTypeOf<
      (session: Session, expectedVersion: number) => Promise<ConditionalPutResult>
    >();
    expectTypeOf<SessionRepository["delete"]>().toEqualTypeOf<(id: SessionId) => Promise<void>>();
  });
});
