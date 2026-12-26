import type { SessionId } from "@yomawari/shared/domain/identity/session.entity";
import type {
  LinkedSession,
  LinkedSessionRepository,
} from "../../../application/identity/linked-session-repository.port";
import { injectable } from "../../../di/injectable";

/** Added characters in a Map: for specs, and the reference the other stores must behave like. */
@injectable()
export class MemoryLinkedSessionRepository implements LinkedSessionRepository {
  private readonly lists = new Map<SessionId, readonly LinkedSession[]>();

  get(mainId: SessionId): Promise<readonly LinkedSession[]> {
    return Promise.resolve(this.lists.get(mainId) ?? []);
  }

  put(mainId: SessionId, linked: readonly LinkedSession[]): Promise<void> {
    this.lists.set(mainId, [...linked]);
    return Promise.resolve();
  }

  delete(mainId: SessionId): Promise<void> {
    this.lists.delete(mainId);
    return Promise.resolve();
  }
}
