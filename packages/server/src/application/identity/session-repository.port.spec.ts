import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { describe, expectTypeOf, it } from "vitest";
import type {
  Session,
  SessionId,
  SessionMetadata,
} from "@yomawari/shared/domain/identity/session.entity";
import type {
  ConditionalPutResult,
  SessionRepository,
  VersionedSession,
} from "./session-repository.port";

describe("SessionRepository", () => {
  it("gets, version-reads, puts, conditionally puts and deletes by key only, asynchronously", () => {
    expectTypeOf<SessionRepository["getMetadata"]>().toEqualTypeOf<
      (id: SessionId) => Promise<SessionMetadata | null>
    >();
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
    expectTypeOf<SessionRepository["takeForLogout"]>().toEqualTypeOf<
      (id: SessionId) => Promise<(() => Promise<string | null>) | null>
    >();
    expectTypeOf<SessionRepository["idsOf"]>().toEqualTypeOf<
      (characterId: CharacterId) => Promise<readonly SessionId[]>
    >();
  });
});
