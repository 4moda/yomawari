import { injectable } from "../../../di/injectable";
import type { SettingsRepository } from "../../../application/identity/settings-repository.port";
import type { OwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import type { Settings } from "@yomawari/shared/domain/identity/settings.entity";

/** Settings in a Map: for specs, and the reference the SQLite store must behave like. */
@injectable()
export class MemorySettingsRepository implements SettingsRepository {
  private readonly items = new Map<OwnerId, Settings>();

  get(ownerId: OwnerId): Promise<Settings | null> {
    return Promise.resolve(this.items.get(ownerId) ?? null);
  }

  put(settings: Settings): Promise<void> {
    this.items.set(settings.ownerId, settings);
    return Promise.resolve();
  }

  delete(ownerId: OwnerId): Promise<void> {
    this.items.delete(ownerId);
    return Promise.resolve();
  }
}
