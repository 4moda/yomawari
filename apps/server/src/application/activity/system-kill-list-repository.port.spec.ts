import { describe, expect, expectTypeOf, it } from "vitest";
import type { SystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import type { SystemKillList } from "@yomawari/domain/activity/system-kill-list.value";
import {
  SYSTEM_KILL_LIST_REPOSITORY_TOKEN,
  type SystemKillListRepository,
} from "./system-kill-list-repository.port";

describe("SystemKillListRepository", () => {
  it("gets and puts one list by its system, and exposes a DI token", () => {
    expectTypeOf<SystemKillListRepository["get"]>().toEqualTypeOf<
      (systemId: SystemId) => Promise<SystemKillList | null>
    >();
    expectTypeOf<SystemKillListRepository["put"]>().toEqualTypeOf<
      (list: SystemKillList) => Promise<void>
    >();
    expect(typeof SYSTEM_KILL_LIST_REPOSITORY_TOKEN).toBe("symbol");
  });
});
