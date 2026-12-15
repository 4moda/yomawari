import { describe, expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import { toSystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import { createKillmail, type Killmail } from "@yomawari/domain/activity/killmail.entity";
import type { EntityNameSource } from "./entity-name-source.port";
import type { FriendSource } from "./friend-source.port";
import { GetSystemKillsUseCase } from "./get-system-kills.usecase";
import type { KillmailSource } from "./killmail-source.port";
import type { SystemKillListRepository } from "./system-kill-list-repository.port";
import type { SystemKillSource } from "./system-kill-source.port";
import type { SystemKillList } from "@yomawari/domain/activity/system-kill-list.value";

const NOW = new Date("2026-12-12T12:00:00Z");
const TAMA = toSystemId(30002813);
const NOBODY = {
  characterId: null,
  corporationId: null,
  allianceId: null,
  shipTypeId: null,
  shipGroupId: null,
};

function ago(minutes: number): Date {
  return new Date(NOW.getTime() - minutes * 60_000);
}

function liveKill(id: number, minutesAgo: number, systemId = TAMA) {
  return createKillmail({
    id,
    occurredAt: ago(minutesAgo),
    systemId,
    victim: NOBODY,
    attackers: [NOBODY, NOBODY, NOBODY],
    totalValue: 5000,
  });
}

function kill(id: number, minutesAgo: number, victim = {}): Killmail {
  return createKillmail({
    id,
    occurredAt: new Date(NOW.getTime() - minutesAgo * 60_000),
    systemId: TAMA,
    victim: { ...NOBODY, ...victim },
    attackers: [NOBODY, NOBODY],
    totalValue: 1000,
  });
}

// A store that outlives the use case, as a database does a restart.
function listStore(): SystemKillListRepository {
  const items = new Map<number, SystemKillList>();
  return {
    get: (systemId) => Promise.resolve(items.get(systemId) ?? null),
    put: (list) => {
      items.set(list.systemId, list);
      return Promise.resolve();
    },
  };
}

function setUp(kills: Killmail[], names: [number, string][] = [], lists = listStore()) {
  let nowMs = NOW.getTime();
  const pass = (minutes: number) => {
    nowMs += minutes * 60_000;
  };
  const fetchSystemKills = vi.fn<SystemKillSource["fetchSystemKills"]>(() =>
    Promise.resolve(kills),
  );
  const resolveNames = vi.fn<EntityNameSource["resolveNames"]>(() =>
    Promise.resolve(new Map(names)),
  );
  // A live feed that holds nothing and covers two hours, unless a test fills it.
  const fetchRecentKills = vi.fn<KillmailSource["fetchRecentKills"]>(() => Promise.resolve([]));
  const historySince = vi.fn<KillmailSource["historySince"]>(() => new Date(nowMs - 120 * 60_000));
  // For a viewer, corporation 98000009 is friendly.
  const friendsOf = vi.fn<FriendSource["friendsOf"]>((viewer) =>
    Promise.resolve({
      relationOf: ({ corporationId }) =>
        viewer !== null && corporationId === 98000009 ? "friendly" : "neutral",
      bandOf: ({ corporationId }) => {
        if (viewer === null) return "neutral";
        return corporationId === 98000009 ? "friendly" : "terrible";
      },
      personalized: viewer !== null,
    }),
  );
  const useCase = new GetSystemKillsUseCase(
    { fetchSystemKills },
    { resolveNames },
    { fetchRecentKills, historySince, blockedUntil: () => null },
    { friendsOf },
    lists,
    // Only alliance 99000001 has a ticker yet.
    {
      knownTickers: () => new Map([[99000001, "SOME"]]),
      loadTickers: () => Promise.resolve(new Map()),
    },
    () => new Date(nowMs),
  );
  return { useCase, fetchSystemKills, resolveNames, fetchRecentKills, historySince, pass, lists };
}

describe("GetSystemKillsUseCase", () => {
  it("tells the victim's ticker and the ship of the first attacker listed", async () => {
    const lost = createKillmail({
      ...kill(1, 10, { allianceId: 99000001 }),
      attackers: [
        { ...NOBODY, shipTypeId: 587 },
        { ...NOBODY, shipTypeId: 603 },
      ],
    });
    const { useCase } = setUp([lost], [[587, "Rifter"]]);

    const [first] = (await useCase.execute(TAMA)).kills;

    expect(first).toMatchObject({
      victimTicker: "SOME",
      attackerShipTypeId: 587,
      attackerShipName: "Rifter",
    });
  });

  it("names the victim with one lookup, null where there is no name", async () => {
    const victim = { shipTypeId: 587, characterId: 91000001, corporationId: 98000001 };
    const { useCase, resolveNames } = setUp(
      [kill(1, 10, victim), kill(2, 20, victim)],
      [
        [587, "Rifter"],
        [91000001, "Some Pilot"],
      ],
    );

    const result = await useCase.execute(TAMA);

    expect(result.observedAt).toEqual(NOW);
    expect(result.kills[0]).toEqual({
      killmailId: 1,
      occurredAt: new Date("2026-12-12T11:50:00Z"),
      victimShipTypeId: 587,
      victimShipName: "Rifter",
      victimCharacterId: 91000001,
      victimName: "Some Pilot",
      victimCorporationId: 98000001,
      victimCorporationName: null,
      victimAllianceId: null,
      victimAllianceName: null,
      victimTicker: null,
      victimStanding: "neutral",
      attackerShipTypeId: null,
      attackerShipName: null,
      attackerCount: 2,
      totalValue: 1000,
      pod: null,
    });
    expect(resolveNames).toHaveBeenCalledTimes(1);
    expect(resolveNames).toHaveBeenCalledWith([587, 91000001, 98000001]);
  });

  it("marks the viewer and their friends as victims, and nobody without a viewer", async () => {
    const viewer = { characterId: toCharacterId(91000001), accessToken: "token", scopes: [] };
    const { useCase, fetchSystemKills } = setUp([
      kill(1, 1, { characterId: 91000001 }),
      kill(2, 2, { characterId: 91000002, corporationId: 98000009 }),
      kill(3, 3, { characterId: 91000003 }),
    ]);

    const [mine, anyone] = await Promise.all([
      useCase.execute(TAMA, viewer),
      useCase.execute(TAMA),
    ]);

    expect(mine.personalized).toBe(true);
    expect(anyone.personalized).toBe(false);
    expect(mine.kills.map((k) => k.victimStanding)).toEqual(["friendly", "friendly", "terrible"]);
    expect(anyone.kills.map((k) => k.victimStanding)).toEqual(["neutral", "neutral", "neutral"]);
    expect(fetchSystemKills).toHaveBeenCalledTimes(1);
  });

  it("makes one line of a ship and its pod, also across the live feed and the list", async () => {
    const pilot = { characterId: 91000001 };
    const { useCase, fetchRecentKills } = setUp([kill(1, 10, { ...pilot, shipTypeId: 587 })]);
    fetchRecentKills.mockResolvedValue([
      createKillmail({
        id: 2,
        occurredAt: ago(9),
        systemId: TAMA,
        victim: { ...NOBODY, ...pilot, shipTypeId: 670 },
        attackers: [{ ...NOBODY, characterId: 91000002 }],
        totalValue: 10,
      }),
    ]);

    const { kills } = await useCase.execute(TAMA);

    expect(kills).toHaveLength(1);
    expect(kills[0]).toMatchObject({
      killmailId: 1,
      attackerCount: 3,
      pod: { killmailId: 2, occurredAt: ago(9), totalValue: 10 },
    });
  });

  it("sorts a ship and its pod by the pod's time", async () => {
    const pilot = { characterId: 91000001 };
    const { useCase } = setUp([
      kill(1, 10, { ...pilot, shipTypeId: 587 }),
      kill(2, 7),
      kill(3, 6, { ...pilot, shipTypeId: 670 }),
    ]);

    const { kills } = await useCase.execute(TAMA);

    expect(kills.map(({ killmailId }) => killmailId)).toEqual([1, 2]);
  });

  it("keeps the source's order", async () => {
    const result = await setUp([kill(2, 1), kill(1, 5)]).useCase.execute(TAMA);

    expect(result.kills.map((k) => k.killmailId)).toEqual([2, 1]);
  });

  it("shares one load between overlapping calls for a system", async () => {
    const { useCase, fetchSystemKills } = setUp([kill(1, 1)]);

    await Promise.all([useCase.execute(TAMA), useCase.execute(TAMA)]);
    expect(fetchSystemKills).toHaveBeenCalledTimes(1);

    await useCase.execute(TAMA);
    expect(fetchSystemKills).toHaveBeenCalledTimes(1);
  });

  it("rejects when the killmail source fails", async () => {
    const { useCase, fetchSystemKills } = setUp([]);
    fetchSystemKills.mockRejectedValueOnce(new Error("zKillboard answered 502"));

    await expect(useCase.execute(TAMA)).rejects.toThrow("502");
  });

  it("puts the live feed's kills first, once each, and fills in older ones from the list", async () => {
    const { useCase, fetchRecentKills } = setUp([kill(2, 30), kill(1, 40)]);
    fetchRecentKills.mockResolvedValue([
      liveKill(2, 30),
      liveKill(3, 1),
      liveKill(4, 2, toSystemId(30000142)),
    ]);

    const result = await useCase.execute(TAMA);

    expect(result.kills.map(({ killmailId }) => killmailId)).toEqual([3, 2, 1]);
    // From the live feed, not the list.
    expect(result.kills[1]).toMatchObject({ attackerCount: 3, totalValue: 5000 });
    expect(result.missing).toBeNull();
  });

  it("answers from the live feed when the list fails, and says older kills are missing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { useCase, fetchSystemKills, fetchRecentKills } = setUp([]);
    fetchSystemKills.mockRejectedValue(new Error("zKillboard answered 500"));
    fetchRecentKills.mockResolvedValue([liveKill(3, 1)]);

    const result = await useCase.execute(TAMA);

    expect(result.kills.map(({ killmailId }) => killmailId)).toEqual([3]);
    expect(result.missing).toBe("older");
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("misses nothing when the list fails but the live feed fills the whole answer", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { useCase, fetchSystemKills, fetchRecentKills } = setUp([]);
    fetchSystemKills.mockRejectedValue(new Error("zKillboard answered 500"));
    fetchRecentKills.mockResolvedValue(Array.from({ length: 16 }, (_, i) => liveKill(i + 1, i)));

    const result = await useCase.execute(TAMA);

    expect(result.kills).toHaveLength(15);
    expect(result.kills[0]?.killmailId).toBe(1);
    expect(result.missing).toBeNull();
    warn.mockRestore();
  });

  it.each([
    ["has no data", null],
    ["is still filling up", ago(10)],
  ])("says the newest may be missing while the live feed %s", async (_, since) => {
    const { useCase, historySince } = setUp([kill(1, 40)]);
    historySince.mockReturnValue(since);

    const result = await useCase.execute(TAMA);

    expect(result.kills).toHaveLength(1);
    expect(result.missing).toBe("recent");
  });
});

const ids = async (result: ReturnType<GetSystemKillsUseCase["execute"]>) =>
  (await result).kills.map(({ killmailId }) => killmailId);

// Lets a refresh that runs behind an answer finish.
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe("GetSystemKillsUseCase with a saved list", () => {
  it("does not ask again while the live feed covers it, also after a restart", async () => {
    const first = setUp([kill(1, 80)]);
    first.fetchRecentKills.mockResolvedValue([liveKill(2, 1)]);
    await first.useCase.execute(TAMA);

    const second = setUp([], [], first.lists);
    // Each time the feed still reaches back to the last look, long after it dropped kill 2.
    second.pass(100);
    await second.useCase.execute(TAMA);
    second.pass(100);
    const result = await second.useCase.execute(TAMA);

    expect(result.kills.map(({ killmailId }) => killmailId)).toEqual([2, 1]);
    expect(result.missing).toBeNull();
    expect(second.fetchSystemKills).not.toHaveBeenCalled();
  });

  it("asks behind the answer after 6 hours of being covered", async () => {
    const { useCase, fetchSystemKills, pass } = setUp([kill(1, 80)]);
    await useCase.execute(TAMA);
    for (let i = 0; i < 3; i += 1) {
      pass(100);
      await useCase.execute(TAMA);
    }
    expect(fetchSystemKills).toHaveBeenCalledTimes(1);

    pass(60);
    expect((await useCase.execute(TAMA)).missing).toBeNull();
    expect(fetchSystemKills).toHaveBeenCalledTimes(2);
  });

  it("answers from it at once after a gap, says so, and reads the new list behind", async () => {
    const { useCase, fetchSystemKills, pass } = setUp([kill(1, 80)]);
    await useCase.execute(TAMA);
    pass(180);
    let arrive: (kills: Killmail[]) => void = () => undefined;
    fetchSystemKills.mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));

    const stale = await useCase.execute(TAMA);

    expect(stale.kills.map(({ killmailId }) => killmailId)).toEqual([1]);
    expect(stale.missing).toBe("recent");
    expect(fetchSystemKills).toHaveBeenCalledTimes(2);

    arrive([kill(2, -100), kill(1, 80)]);
    await settle();
    const fresh = await useCase.execute(TAMA);

    expect(fresh.kills.map(({ killmailId }) => killmailId)).toEqual([2, 1]);
    expect(fresh.missing).toBeNull();
    expect(fetchSystemKills).toHaveBeenCalledTimes(2);
  });

  it("asks no sooner than 5 minutes later while the live feed has no data", async () => {
    const { useCase, fetchSystemKills, historySince, pass } = setUp([]);
    historySince.mockReturnValue(null);
    await useCase.execute(TAMA);
    pass(4);
    expect((await useCase.execute(TAMA)).missing).toBe("recent");
    expect(fetchSystemKills).toHaveBeenCalledTimes(1);

    pass(1);
    await useCase.execute(TAMA);
    expect(fetchSystemKills).toHaveBeenCalledTimes(2);
  });

  it("keeps showing it, as incomplete, when zKillboard fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { useCase, fetchSystemKills, pass } = setUp([kill(1, 80)]);
    await useCase.execute(TAMA);
    pass(180);
    fetchSystemKills.mockRejectedValue(new Error("zKillboard answered 500"));

    const result = await useCase.execute(TAMA);
    await settle();

    expect(result.kills).toHaveLength(1);
    expect(result.missing).toBe("recent");
    expect(warn).toHaveBeenCalledOnce();
    expect(await ids(useCase.execute(TAMA))).toEqual([1]);
    warn.mockRestore();
  });

  it("waits for zKillboard rather than answer an empty list that may miss kills", async () => {
    const { useCase, fetchSystemKills, pass } = setUp([]);
    await useCase.execute(TAMA);
    pass(180);
    fetchSystemKills.mockRejectedValueOnce(new Error("zKillboard answered 500"));
    await expect(useCase.execute(TAMA)).rejects.toThrow("500");

    fetchSystemKills.mockResolvedValueOnce([kill(2, -100)]);
    expect(await ids(useCase.execute(TAMA))).toEqual([2]);
  });

  it("forgets a list after a week", async () => {
    const { useCase, fetchSystemKills, pass } = setUp([kill(1, 80)]);
    await useCase.execute(TAMA);
    pass(7 * 24 * 60);
    fetchSystemKills.mockRejectedValue(new Error("zKillboard answered 500"));

    await expect(useCase.execute(TAMA)).rejects.toThrow("500");
  });
});
