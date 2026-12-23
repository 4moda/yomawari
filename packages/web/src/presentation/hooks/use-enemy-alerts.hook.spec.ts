import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Report } from "../../domain/report.value";
import { useEnemyAlerts } from "./use-enemy-alerts.hook";
import type { Reports } from "./use-kill-reports.hook";

const distances = new Map([
  [1, 0],
  [3, 3],
]);

const intel = (systemId: number, at: number): Report => ({
  systemId,
  enemies: null,
  losses: null,
  intel: { id: String(at), at, notVisible: false, count: 1, ships: [], pilots: [] },
});

const answer = (...reports: Report[]) =>
  ({ reports, now: Date.now(), minutes: 10 }) as unknown as Reports;

function start(muted = false) {
  const sound = {
    ready: () => true,
    unlock: vi.fn(),
    subscribe: () => () => undefined,
    play: vi.fn(),
  };
  const options = { characterId: 1, distances, maxJumps: 5 };
  const hook = renderHook(
    ({ reports }: { reports: Reports }) => useEnemyAlerts(reports, options, muted ? null : sound),
    { initialProps: { reports: answer() } },
  );
  const later = () => Date.now() + 1000;
  return { sound, later, ...hook };
}

describe("useEnemyAlerts", () => {
  it("clears alerts while the system is unknown, and then alerts on new reports only", () => {
    const sound = {
      ready: () => true,
      unlock: vi.fn(),
      subscribe: () => () => undefined,
      play: vi.fn(),
    };
    const options = { characterId: 1, distances, maxJumps: 5 };
    const { result, rerender } = renderHook(
      ({ reports, located }: { reports: Reports; located: boolean }) =>
        useEnemyAlerts(
          reports,
          { ...options, distances: located ? distances : null, located },
          sound,
        ),
      { initialProps: { reports: answer(), located: true } },
    );
    const first = intel(1, Date.now() + 1000);
    rerender({ reports: answer(first), located: true });
    expect(result.current.alerts).toHaveLength(1);
    expect(sound.play).toHaveBeenCalledOnce();
    rerender({ reports: answer(first), located: false });
    expect(result.current.alerts).toEqual([]);
    const unseen = intel(3, Date.now() + 2000);
    rerender({ reports: answer(first, unseen), located: false });
    expect(result.current.alerts).toEqual([]);
    expect(sound.play).toHaveBeenCalledOnce();
    rerender({ reports: answer(first, unseen), located: true });
    expect(result.current.alerts).toEqual([]);
    rerender({ reports: answer(first, unseen), located: true });
    expect(sound.play).toHaveBeenCalledOnce();
    rerender({ reports: answer(intel(1, Date.now() + 3000), unseen), located: true });
    expect(result.current.alerts).toHaveLength(1);
    expect(sound.play).toHaveBeenCalledTimes(2);
  });
  it("does not replay a previously friendly Intel report or prevent a genuine new report from alarming", () => {
    const sound = {
      ready: () => true,
      unlock: vi.fn(),
      subscribe: () => () => undefined,
      play: vi.fn(),
    };
    const props = (reports: Reports, observedIntel: { systemId: number; id: string }[]) => ({
      reports,
      observedIntel,
    });
    const { result, rerender } = renderHook(
      ({ reports, observedIntel }) =>
        useEnemyAlerts(
          reports,
          { characterId: 1, distances, maxJumps: 5, located: true, observedIntel },
          sound,
        ),
      { initialProps: props(answer(), []) },
    );
    const at = Date.now() + 1000;
    const previouslyFriendly = { systemId: 1, id: String(at) };
    rerender(props(answer(), [previouslyFriendly])); // Raw line known, hidden by standing.
    rerender(props(answer(intel(1, at)), [previouslyFriendly])); // Socket loss makes it visible.
    expect(result.current.alerts).toEqual([]);
    expect(sound.play).not.toHaveBeenCalled();
    const fresh = { systemId: 1, id: String(at + 1000) };
    rerender(props(answer(intel(1, at + 1000)), [previouslyFriendly, fresh]));
    expect(result.current.alerts).toMatchObject([{ at: at + 1000, source: "intel" }]);
    expect(sound.play).toHaveBeenCalledOnce();
  });

  it("lists new enemies, newest first, and sounds them once by how near they are", () => {
    const { sound, later, result, rerender } = start();
    const far = intel(3, later());
    rerender({ reports: answer(far) });
    expect(sound.play.mock.calls).toEqual([["near"]]);

    const here = intel(1, later());
    rerender({ reports: answer(here, far) });
    expect(sound.play.mock.calls).toEqual([["near"], ["close"]]);
    expect(result.current.alerts.map(({ systemId }) => systemId)).toEqual([1, 3]);

    act(() => {
      result.current.dismiss(result.current.alerts[0]?.id ?? 0);
    });
    expect(result.current.alerts.map(({ systemId }) => systemId)).toEqual([3]);
    expect(sound.play).toHaveBeenCalledTimes(2);
  });

  it("brings a system's card up to date within the cool-down, without a sound", () => {
    const { sound, later, result, rerender } = start();
    rerender({ reports: answer(intel(3, later())) });
    const id = result.current.alerts[0]?.id;
    const newer = later() + 1000;
    rerender({ reports: answer(intel(3, newer)) });

    expect(result.current.alerts).toMatchObject([{ id, at: newer }]);
    expect(sound.play).toHaveBeenCalledOnce();
  });

  it("still shows them when muted, and nothing of what was there on load", () => {
    const { sound, later, result, rerender } = start(true);
    rerender({ reports: answer(intel(3, Date.now() - 60_000)) });
    expect(result.current.alerts).toEqual([]);

    rerender({ reports: answer(intel(3, later())) });
    expect(result.current.alerts).toHaveLength(1);
    expect(sound.play).not.toHaveBeenCalled();
  });
});
