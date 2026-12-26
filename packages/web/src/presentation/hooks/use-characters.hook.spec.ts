import { act, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GameClientApi } from "../../application/game-client-api.port";
import type { LocationApi } from "../../application/location-api.port";
import { GameClientApiProvider } from "../providers/game-client-api.provider";
import { JumpBridgesApiProvider } from "../providers/jump-bridges-api.provider";
import { LocationApiProvider } from "../providers/location-api.provider";
import type { Auth } from "./use-auth.hook";
import { useCharacters, type WatchedCharacter } from "./use-characters.hook";

const MAIN = 1;
const SCOUT = 2;
const HAULER = 3;

const unused = () => Promise.reject(new Error("not used"));

const linked = [
  { characterId: SCOUT, characterName: "Scout Pilot", scopes: [], loginRequired: false },
  { characterId: HAULER, characterName: "Hauler Pilot", scopes: [], loginRequired: true },
];
const auth = (linkedCharacters: typeof linked): Auth => ({
  state: {
    status: "ok",
    value: {
      loginAvailable: true,
      session: {
        characterId: MAIN,
        characterName: "Some Pilot",
        scopes: [],
        createdAt: "2026-12-08T12:00:00.000Z",
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      },
      linkedCharacters,
    },
  },
  loggingOut: false,
  logOut: unused,
  removeCharacter: unused,
  acceptTerms: unused,
  deleteSavedData: unused,
});

const current = vi.fn<LocationApi["current"]>();
const online = vi.fn<GameClientApi["online"]>();
const inputs = { folder: null, ready: true, systems: null };

function setUp(linkedCharacters = linked) {
  const state = auth(linkedCharacters);
  return renderHook(() => useCharacters(state, inputs), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(LocationApiProvider, {
        api: { current },
        children: createElement(JumpBridgesApiProvider, {
          api: {
            get: () =>
              Promise.resolve({
                kind: "ok" as const,
                value: { bridges: [{ from: 1, to: 2, kind: "jumpBridge" as const }] },
              }),
          },
          children: createElement(GameClientApiProvider, {
            api: { online, setWaypoint: unused, showInformation: unused },
            children,
          }),
        }),
      }),
  });
}

/** What the CharacterWatch of the scout would tell. */
const scoutAt = (systemId: number) =>
  ({
    location: {
      location: { status: "located", source: "esi", systemId, observedAt: 0 },
      pending: false,
      permissionDenied: false,
      refresh: vi.fn(),
    },
    jumpBridges: { status: "ok", pairs: [] },
  }) as unknown as WatchedCharacter;

beforeEach(() => {
  window.localStorage.clear();
  current.mockReset().mockResolvedValue({ kind: "ok", value: { systemId: 100 } });
  online.mockReset().mockResolvedValue({ kind: "ok", value: { online: true } });
});

describe("useCharacters", () => {
  it("follows the one character, asking nothing more, when there are no others", async () => {
    const { result } = setUp([]);
    await waitFor(() => {
      expect(result.current.player).toMatchObject({ status: "located", systemId: 100 });
    });
    expect(result.current).toMatchObject({ several: false, everyone: false, watches: [] });
    expect(online).not.toHaveBeenCalled();
  });

  it("shows everyone at first, and watches only those whose login is good", async () => {
    const { result } = setUp();
    await waitFor(() => {
      expect(result.current.pilots).toHaveLength(1);
    });
    expect(result.current).toMatchObject({ everyone: true, player: undefined });
    expect(result.current.watches).toEqual([{ characterId: SCOUT, inputs }]);
    expect(result.current.linkedProblems).toEqual(new Map([[HAULER, "sessionEnded"]]));
    expect(online.mock.calls).toEqual([[MAIN], [SCOUT]]);

    act(() => {
      result.current.onWatched(SCOUT, scoutAt(200));
    });
    expect(result.current.pilots.map(({ name, systemId }) => [name, systemId])).toEqual([
      ["Some Pilot", 100],
      ["Scout Pilot", 200],
    ]);
    expect(result.current.jumpBridges.partial).toEqual([
      expect.objectContaining({ unknown: ["Hauler Pilot"] }),
    ]);
  });

  it("leaves out who is not in the game, and stops asking where they are", async () => {
    online.mockImplementation((id) =>
      Promise.resolve({ kind: "ok", value: { online: id === MAIN } }),
    );
    const { result } = setUp();
    act(() => {
      result.current.onWatched(SCOUT, scoutAt(200));
    });
    await waitFor(() => {
      expect(result.current.pilots.map(({ name }) => name)).toEqual(["Some Pilot"]);
    });
    expect(result.current.watches).toEqual([{ characterId: SCOUT, inputs: null }]);
  });

  it("is about the one shown only, with commands offered to it first", () => {
    const { result } = setUp();
    act(() => {
      result.current.show(SCOUT);
      result.current.onWatched(SCOUT, scoutAt(200));
    });
    expect(result.current).toMatchObject({ everyone: false, player: { systemId: 200 } });
    expect(result.current.pilots.map(({ name }) => name)).toEqual(["Scout Pilot"]);
    expect(result.current.targets.map(({ id }) => id)).toEqual([SCOUT, MAIN, HAULER]);
    act(() => {
      result.current.show(MAIN);
    });
    expect(result.current.watches).toEqual([]);
  });
});
