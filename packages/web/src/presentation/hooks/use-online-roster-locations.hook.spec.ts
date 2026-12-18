import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthApi } from "../../application/auth-api.port";
import {
  ONLINE_ROSTER_MAX_AGE_MS,
  useOnlineRosterLocations,
} from "./use-online-roster-locations.hook";

const createdAt = "2026-12-18T00:00:00.000Z";
const expiresAt = "2027-01-18T00:00:00.000Z";
const markers = [{ characterId: 90000001, characterName: "Pilot A", systemId: 30000142 }];

function setup() {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(createdAt));
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const load = vi.fn<NonNullable<AuthApi["onlineRosterLocations"]>>().mockResolvedValue({
    kind: "ok",
    value: { observedAt: createdAt, markers },
  });
  const me = vi.fn<AuthApi["me"]>().mockResolvedValue({
    kind: "ok",
    value: {
      loginAvailable: true,
      onlineRosterLocationsAvailable: true,
      session: {
        characterId: 90000002,
        characterName: "Pilot B",
        scopes: [],
        createdAt,
        expiresAt,
      },
    },
  });
  const api: AuthApi = { me, onlineRosterLocations: load, logout: vi.fn() };
  const hook = renderHook(
    ({ active }) => useOnlineRosterLocations(api, active, createdAt, expiresAt),
    {
      initialProps: { active: true },
    },
  );
  return { hook, load, me, visibility };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("online roster marker proof", () => {
  it("expires while a refresh is hanging and drops proof immediately on logout", async () => {
    const { hook, load } = setup();
    load.mockImplementation(() => new Promise(() => {}));
    await act(async () => {});
    expect(hook.result.current).toEqual(markers);
    await act(() => vi.advanceTimersByTimeAsync(ONLINE_ROSTER_MAX_AGE_MS));
    expect(load).toHaveBeenCalledTimes(2);
    expect(hook.result.current).toEqual([]);
    hook.rerender({ active: false });
    expect(hook.result.current).toEqual([]);
  });

  it("drops proof on hidden visibility and rejects a new browser binding after returning", async () => {
    const { hook, me, visibility } = setup();
    await act(async () => {});
    expect(hook.result.current).toEqual(markers);
    visibility.mockReturnValue("hidden");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });
    expect(hook.result.current).toEqual([]);
    me.mockResolvedValue({ kind: "ok", value: { loginAvailable: true, session: null } });
    visibility.mockReturnValue("visible");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });
    expect(hook.result.current).toEqual([]);
  });
});
