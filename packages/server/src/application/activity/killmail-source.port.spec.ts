import { describe, expect, expectTypeOf, it } from "vitest";
import type { Killmail } from "@yomawari/shared/domain/activity/killmail.entity";
import { KILLMAIL_SOURCE_TOKEN, type KillmailSource } from "./killmail-source.port";

describe("KillmailSource", () => {
  it("fetches recent killmails asynchronously and exposes a DI token", () => {
    expectTypeOf<KillmailSource["fetchRecentKills"]>().toEqualTypeOf<
      (since: Date) => Promise<readonly Killmail[]>
    >();
    expectTypeOf<KillmailSource["historySince"]>().toEqualTypeOf<() => Date | null>();
    expectTypeOf<KillmailSource["blockedUntil"]>().toEqualTypeOf<() => Date | null>();
    expect(typeof KILLMAIL_SOURCE_TOKEN).toBe("symbol");
  });
});
