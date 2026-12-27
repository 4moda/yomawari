import { act, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GameClientApi } from "../../application/game-client-api.port";
import { GameClientApiProvider } from "../providers/game-client-api.provider";
import { useGameClient } from "./use-game-client.hook";
import type { OnlineState } from "./use-online.hook";
import type { Analytics } from "../../application/analytics.port";
import { AnalyticsProvider } from "../providers/analytics.provider";

const pilot = { id: 90000001, name: "Test Pilot" };
const jita = {
  id: 30000142,
  name: "Jita",
  securityStatus: 0.9,
  securityBand: "high" as const,
  regionName: "The Forge",
};

/** A fake server: nothing is ever sent to a game. */
function fakeApi() {
  return {
    online: vi.fn<GameClientApi["online"]>(() =>
      Promise.resolve({ kind: "ok", value: { online: false } }),
    ),
    setWaypoint: vi.fn<GameClientApi["setWaypoint"]>(() =>
      Promise.resolve({ kind: "ok", value: { status: "sent" } }),
    ),
    showInformation: vi.fn<GameClientApi["showInformation"]>(() =>
      Promise.resolve({ kind: "error", code: "forbidden", reason: "scopeMissing" }),
    ),
  };
}

const count = vi.fn();
const analytics: Analytics = {
  choice: () => "allowed",
  choose: () => undefined,
  forget: () => undefined,
  count,
  countProblem: () => undefined,
  configure: () => undefined,
  subscribe: () => () => undefined,
};

const NOT_ASKED: ReadonlyMap<number, OnlineState> = new Map();
const refresh = vi.fn();

function renderClient(api: GameClientApi, characters = [pilot], online = NOT_ASKED) {
  return renderHook(() => useGameClient(characters, online, refresh), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(AnalyticsProvider, {
        analytics,
        children: createElement(GameClientApiProvider, { api, children }),
      }),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useGameClient", () => {
  it("has nobody to send to while logged out", () => {
    expect(renderClient(fakeApi(), []).result.current.menu.characters).toEqual([]);
  });

  it("lists every character with whether it is online, and sends nothing by itself", () => {
    const api = fakeApi();
    const second = { id: 90000002, name: "Second Pilot" };
    const online = new Map([[second.id, { online: false, confirmed: false, confirmedAt: 0 }]]);
    const { menu } = renderClient(api, [pilot, second], online).result.current;
    expect(menu.characters).toEqual([
      { ...pilot, online: null },
      { ...second, online: false },
    ]);
    menu.refresh();
    expect(refresh).toHaveBeenCalledOnce();
    expect(api.online).not.toHaveBeenCalled();
    expect(api.setWaypoint).not.toHaveBeenCalled();
    expect(api.showInformation).not.toHaveBeenCalled();
  });

  it("keeps one notice per character, with the latest outcome", async () => {
    const api = fakeApi();
    const { result } = renderClient(api);
    const character = { ...pilot, online: true };

    act(() => {
      result.current.menu.send("waypoint", character, jita);
    });
    await waitFor(() => {
      expect(result.current.notices).toMatchObject([{ command: "waypoint", outcome: "done" }]);
    });
    expect(api.setWaypoint).toHaveBeenCalledExactlyOnceWith(90000001, {
      systemId: 30000142,
      mode: "waypoint",
    });
    expect(count).not.toHaveBeenCalled();

    act(() => {
      result.current.menu.send("information", character, jita);
    });
    await waitFor(() => {
      expect(result.current.notices).toMatchObject([
        { command: "information", outcome: "scopeMissing", characterName: "Test Pilot" },
      ]);
    });

    api.setWaypoint.mockResolvedValueOnce({ kind: "error", code: "unauthorized" });
    act(() => {
      result.current.menu.send("destination", character, jita);
    });
    await waitFor(() => {
      expect(result.current.notices).toMatchObject([{ outcome: "loggedOut" }]);
    });
    expect(count).not.toHaveBeenCalled();
    act(() => {
      result.current.menu.send("destination", character, jita);
    });
    await waitFor(() => {
      expect(count).toHaveBeenCalledExactlyOnceWith("set_destination");
    });

    act(() => {
      result.current.dismiss(result.current.notices[0]?.serial ?? 0);
    });
    expect(result.current.notices).toEqual([]);
  });

  it("tells what came of it for each character it was sent to", async () => {
    const api = fakeApi();
    const second = { id: 90000002, name: "Second Pilot" };
    api.setWaypoint.mockResolvedValueOnce({ kind: "error", code: "unauthorized" });
    const { result } = renderClient(api, [pilot, second]);
    act(() => {
      for (const character of result.current.menu.characters) {
        result.current.menu.send("waypoint", character, jita);
      }
    });
    await waitFor(() => {
      expect(result.current.notices).toMatchObject([
        { characterName: "Test Pilot", outcome: "loggedOut" },
        { characterName: "Second Pilot", outcome: "done" },
      ]);
    });
  });

  it("says when the name was copied, or could not be", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const { result } = renderClient(fakeApi());

    act(() => {
      result.current.menu.copyName(jita);
    });
    await waitFor(() => {
      expect(result.current.notices).toMatchObject([{ command: "copy", outcome: "done" }]);
    });
    expect(writeText).toHaveBeenCalledExactlyOnceWith("Jita");

    vi.stubGlobal("navigator", {});
    act(() => {
      result.current.menu.copyName(jita);
    });
    await waitFor(() => {
      expect(result.current.notices).toMatchObject([{ command: "copy", outcome: "failed" }]);
    });
  });
});
