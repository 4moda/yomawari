import { createToken } from "../../di/token";
import type { SystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import type { SystemKillList } from "@yomawari/domain/activity/system-kill-list.value";

/**
 * Keeps each system's killmail list over restarts (ADR 0009, ADR 0018): one document per system,
 * read and written by its key, the last write winning. A store may delete a list from
 * `killListExpiresAt` on, and may also still give it back: the caller checks.
 */
export interface SystemKillListRepository {
  get(systemId: SystemId): Promise<SystemKillList | null>;
  put(list: SystemKillList): Promise<void>;
}

export const SYSTEM_KILL_LIST_REPOSITORY_TOKEN = createToken<SystemKillListRepository>(
  "activity.SystemKillListRepository",
);
