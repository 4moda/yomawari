import { describe, expect, it } from "vitest";
import { createKillmail } from "./killmail.entity";
import { lastLossAt, mergePods, POD_WINDOW_MS } from "./pod-merge.service";

const CAPSULE = 670;
const RIFTER = 587;
const participant = (characterId: number | null, shipTypeId = RIFTER) => ({
  characterId,
  corporationId: null,
  allianceId: null,
  shipTypeId,
  shipGroupId: null,
});
const kill = (
  id: number,
  seconds: number,
  victim: number | null,
  shipTypeId: number,
  attackers: (number | null)[] = [9],
  systemId = 30000142,
) =>
  createKillmail({
    id,
    occurredAt: new Date(seconds * 1000),
    systemId,
    victim: participant(victim, shipTypeId),
    attackers: attackers.map((who) => participant(who)),
    totalValue: id * 100,
  });
const ids = (kills: Parameters<typeof mergePods>[0]) =>
  mergePods(kills).map(({ id, pod }) => [id, pod?.killmailId ?? null]);
const WINDOW = POD_WINDOW_MS / 1000;

describe("mergePods", () => {
  it("makes one of a ship and the pod lost after it, with the attackers of both once", () => {
    const merged = mergePods([
      kill(2, 30, 1, CAPSULE, [8, 9, null]),
      kill(1, 0, 1, RIFTER, [7, 8, null]),
    ]);

    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      id: 1,
      totalValue: 100,
      pod: { killmailId: 2, occurredAt: new Date(30_000), totalValue: 200 },
    });
    expect(merged[0]?.attackers.map(({ characterId }) => characterId)).toEqual([7, 8, null, 9]);
  });

  it("dates a merged kill by the pod", () => {
    const merged = mergePods([
      kill(1, 0, 1, RIFTER),
      kill(2, 30, 1, CAPSULE),
      kill(3, 10, 2, RIFTER),
    ]);

    expect(merged.map(lastLossAt)).toEqual([new Date(30_000), new Date(10_000)]);
  });

  it("holds the window, to the second", () => {
    expect(ids([kill(1, 0, 1, RIFTER), kill(2, WINDOW, 1, CAPSULE)])).toEqual([[1, 2]]);
    expect(ids([kill(1, 0, 1, RIFTER), kill(2, WINDOW + 1, 1, CAPSULE)])).toEqual([
      [1, null],
      [2, null],
    ]);
  });

  it("takes a ship and a pod of the same second", () => {
    expect(ids([kill(2, 0, 1, CAPSULE), kill(1, 0, 1, RIFTER)])).toEqual([[1, 2]]);
  });

  it("keeps a pod of its own with no ship before it, in another system or after another pod", () => {
    expect(ids([kill(1, 0, 1, CAPSULE)])).toEqual([[1, null]]);
    expect(ids([kill(1, 10, 1, RIFTER), kill(2, 0, 1, CAPSULE)])).toEqual([
      [1, null],
      [2, null],
    ]);
    expect(ids([kill(1, 0, 1, RIFTER), kill(2, 10, 1, CAPSULE, [9], 30000144)])).toEqual([
      [1, null],
      [2, null],
    ]);
    expect(ids([kill(1, 0, 1, RIFTER), kill(2, 10, 1, CAPSULE), kill(3, 20, 1, CAPSULE)])).toEqual([
      [1, 2],
      [3, null],
    ]);
  });

  it("gives the pod to the newest ship", () => {
    expect(ids([kill(1, 0, 1, RIFTER), kill(2, 10, 1, RIFTER), kill(3, 20, 1, CAPSULE)])).toEqual([
      [1, null],
      [2, 3],
    ]);
  });

  it("never merges different or unknown pilots", () => {
    expect(ids([kill(1, 0, 1, RIFTER), kill(2, 10, 2, CAPSULE)])).toEqual([
      [1, null],
      [2, null],
    ]);
    expect(ids([kill(1, 0, null, RIFTER), kill(2, 10, null, CAPSULE)])).toEqual([
      [1, null],
      [2, null],
    ]);
  });
});
