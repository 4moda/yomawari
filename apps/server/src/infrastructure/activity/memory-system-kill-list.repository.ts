import { injectable } from "../../di/injectable";
import type { SystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import type { SystemKillListRepository } from "../../application/activity/system-kill-list-repository.port";
import type { SystemKillList } from "@yomawari/domain/activity/system-kill-list.value";

/** Killmail lists in a Map: for specs, and the reference the SQLite store must behave like. */
@injectable()
export class MemorySystemKillListRepository implements SystemKillListRepository {
  private readonly items = new Map<SystemId, SystemKillList>();

  get(systemId: SystemId): Promise<SystemKillList | null> {
    return Promise.resolve(this.items.get(systemId) ?? null);
  }

  put(list: SystemKillList): Promise<void> {
    this.items.set(list.systemId, list);
    return Promise.resolve();
  }
}
