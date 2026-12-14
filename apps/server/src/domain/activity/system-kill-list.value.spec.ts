import { describe, expect, it } from "vitest";
import { toSystemId } from "../../shared-kernel/system-id.value";
import { createKillmail } from "./killmail.entity";
import {
  fetchedKillList,
  isCoveredByLiveFeed,
  isRefreshDue,
  killListExpiresAt,
  mergeKillLists,
  withLiveKills,
} from "./system-kill-list.value";

const NOW = new Date("2026-12-14T12:00:00Z");
const TAMA = toSystemId(30002813);

const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

function kill(id: number, minutesAgo: number, totalValue = 1) {
  const nobody = {
    characterId: null,
    corporationId: null,
    allianceId: null,
    shipTypeId: null,
    shipGroupId: null,
  };
  return createKillmail({
    id,
    occurredAt: ago(minutesAgo),
    systemId: TAMA,
    victim: nobody,
    attackers: [],
    totalValue,
  });
}

describe("SystemKillList", () => {
  it("counts a fetched list as complete only up to zKillboard's lag", () => {
    expect(fetchedKillList(TAMA, [], NOW).completeUntil).toEqual(ago(65));
  });

  it("merges by id, newest first, keeping the newer copy and the later times", () => {
    const older = { ...fetchedKillList(TAMA, [kill(1, 30), kill(2, 20)], ago(60)) };
    const newer = fetchedKillList(TAMA, [kill(3, 10), kill(2, 20, 9)], NOW);

    const merged = mergeKillLists({ ...older, completeUntil: ago(1) }, newer, 2);

    expect(merged.kills.map(({ id, totalValue }) => [id, totalValue])).toEqual([
      [3, 1],
      [2, 9],
    ]);
    expect(merged.fetchedAt).toEqual(NOW);
    expect(merged.completeUntil).toEqual(ago(1));
    expect(mergeKillLists(null, newer, 15)).toEqual(newer);
  });

  it("is covered only when the feed reaches back into the list", () => {
    const list = fetchedKillList(TAMA, [], NOW);

    expect(isCoveredByLiveFeed(list, ago(66))).toBe(true);
    expect(isCoveredByLiveFeed(list, ago(65))).toBe(false);
    expect(isCoveredByLiveFeed(list, null)).toBe(false);
  });

  it("moves its completeness along with the feed only while covered", () => {
    const list = fetchedKillList(TAMA, [kill(1, 90)], ago(30));
    const live = [kill(2, 5)];

    const covered = withLiveKills(list, live, true, NOW, 15);
    const gap = withLiveKills(list, live, false, NOW, 15);

    expect(covered.completeUntil).toEqual(ago(10));
    expect(gap.completeUntil).toEqual(ago(95));
    expect(gap.kills.map(({ id }) => id)).toEqual([2, 1]);
    expect(covered.fetchedAt).toEqual(ago(30));
  });

  it("is asked for again after 5 minutes, or 6 hours while covered", () => {
    const listed = (minutesAgo: number) => fetchedKillList(TAMA, [], ago(minutesAgo));

    expect(isRefreshDue(listed(4), false, NOW)).toBe(false);
    expect(isRefreshDue(listed(5), false, NOW)).toBe(true);
    expect(isRefreshDue(listed(359), true, NOW)).toBe(false);
    expect(isRefreshDue(listed(360), true, NOW)).toBe(true);
  });

  it("expires a week after it was read from zKillboard", () => {
    expect(killListExpiresAt(fetchedKillList(TAMA, [], NOW))).toEqual(
      new Date("2026-12-21T12:00:00Z"),
    );
  });
});
