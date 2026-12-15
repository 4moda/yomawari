import { describe, expect, expectTypeOf, it } from "vitest";
import type { SystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import type { Killmail } from "@yomawari/domain/activity/killmail.entity";
import { SYSTEM_KILL_SOURCE_TOKEN, type SystemKillSource } from "./system-kill-source.port";

describe("SystemKillSource", () => {
  it("fetches one system's killmails asynchronously and exposes a DI token", () => {
    expectTypeOf<SystemKillSource["fetchSystemKills"]>().toEqualTypeOf<
      (systemId: SystemId) => Promise<readonly Killmail[]>
    >();
    expect(typeof SYSTEM_KILL_SOURCE_TOKEN).toBe("symbol");
  });
});
