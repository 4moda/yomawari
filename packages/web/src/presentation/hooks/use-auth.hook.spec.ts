import { createElement, type ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TERMS_VERSION } from "@yomawari/shared/terms";
import type { Analytics } from "../../application/analytics.port";
import type { AuthApi } from "../../application/auth-api.port";
import { AnalyticsProvider } from "../providers/analytics.provider";
import { AuthApiProvider, useAuth } from "../providers/auth-api.provider";
import {
  activeSession,
  linkedCharacters,
  AUTH_RETRY_MAX_MS,
  AUTH_RETRY_MS,
  loginSession,
} from "./use-auth.hook";

const pilot = {
  loginAvailable: true,
  session: {
    characterId: 91000001,
    characterName: "Some Pilot",
    scopes: [],
    createdAt: "2026-12-08T12:00:00.000Z",
    expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
  },
};
const loggedOut = { loginAvailable: true, session: null };

function render(api: AuthApi) {
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(AuthApiProvider, { api, children });
  const hook = renderHook(() => useAuth(), { wrapper });
  return {
    ...hook,
    setApi: (next: AuthApi) => {
      api = next;
      hook.rerender();
    },
  };
}

/** `me` answers the pilot once, then fails. */
function meOnce() {
  return vi
    .fn<AuthApi["me"]>()
    .mockResolvedValueOnce({ kind: "ok", value: pilot })
    .mockResolvedValue({ kind: "error", code: "internal" });
}

describe("useAuth", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("gives the analytics ID of the answer to the statistics, before the login shows", async () => {
    const configure = vi.fn();
    const analytics: Analytics = {
      choice: () => "allowed",
      choose: () => undefined,
      forget: () => undefined,
      count: () => undefined,
      countProblem: () => undefined,
      configure,
      subscribe: () => () => undefined,
    };
    const value = { ...pilot, analyticsMeasurementId: "G-TEST" };
    const api: AuthApi = {
      me: () => Promise.resolve({ kind: "ok", value }),
      logout: () => Promise.reject(new Error("not used")),
    };
    const shown: number[] = [];
    renderHook(
      () => {
        if (loginSession(useAuth().state) !== null) shown.push(configure.mock.calls.length);
      },
      {
        wrapper: ({ children }: { children: ReactNode }) =>
          createElement(AnalyticsProvider, {
            analytics,
            children: createElement(AuthApiProvider, { api, children }),
          }),
      },
    );
    await waitFor(() => {
      expect(shown[0]).toBe(1);
    });
    expect(configure).toHaveBeenCalledExactlyOnceWith("G-TEST");
  });

  it("asks again after a failure, waiting twice as long each time, until it is answered", async () => {
    vi.useFakeTimers();
    let up = false;
    const me = vi.fn<AuthApi["me"]>(() =>
      Promise.resolve(up ? { kind: "ok", value: pilot } : { kind: "error", code: "internal" }),
    );
    const { result } = render({ me, logout: () => Promise.reject(new Error("not used")) });
    const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

    await pass(0);
    expect(result.current.state).toEqual({ status: "error" });
    await pass(AUTH_RETRY_MS);
    expect(me).toHaveBeenCalledTimes(2);
    await pass(2 * AUTH_RETRY_MS - 1);
    expect(me).toHaveBeenCalledTimes(2);
    await pass(1);
    expect(me).toHaveBeenCalledTimes(3);
    // The wait stops growing at the maximum.
    await pass(10 * AUTH_RETRY_MAX_MS);
    const calls = me.mock.calls.length;
    await pass(AUTH_RETRY_MAX_MS);
    expect(me).toHaveBeenCalledTimes(calls + 1);

    up = true;
    await pass(AUTH_RETRY_MAX_MS);
    expect(result.current.state).toEqual({ status: "ok", value: pilot });
    // Answered: no more asking.
    const answered = me.mock.calls.length;
    await pass(10 * AUTH_RETRY_MAX_MS);
    expect(me).toHaveBeenCalledTimes(answered);
  });

  it("stops asking once it is gone", async () => {
    vi.useFakeTimers();
    const me = vi.fn<AuthApi["me"]>(() => Promise.reject(new Error("offline")));
    const { unmount } = render({ me, logout: () => Promise.reject(new Error("not used")) });
    await act(() => vi.advanceTimersByTimeAsync(0));

    unmount();
    await vi.advanceTimersByTimeAsync(10 * AUTH_RETRY_MAX_MS);

    expect(me).toHaveBeenCalledTimes(1);
  });

  it("is loading, then gives who is logged in", async () => {
    const { result } = render({
      me: () => Promise.resolve({ kind: "ok", value: pilot }),
      logout: () => Promise.reject(new Error("not used")),
    });

    expect(result.current.state).toEqual({ status: "loading" });
    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "ok", value: pilot });
    });
  });

  it.each([
    ["an error answer", () => Promise.resolve({ kind: "error", code: "internal" } as const)],
    ["a rejection", () => Promise.reject(new Error("boom"))],
  ])("is an error after %s", async (_name, me) => {
    const { result } = render({ me, logout: () => Promise.reject(new Error("not used")) });

    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "error" });
    });
  });

  it("hides the session at its advertised expiry after a long-lived login", async () => {
    vi.useFakeTimers();
    const duration = 30 * 86_400_000;
    const expiresAt = new Date(Date.now() + duration).toISOString();
    const me = {
      ...pilot,
      session: { ...pilot.session, expiresAt },
    };
    const { result } = render({
      me: () => Promise.resolve({ kind: "ok", value: me }),
      logout: () => Promise.reject(new Error("not used")),
    });
    const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

    await pass(duration - 1);
    expect(result.current.state).toEqual({ status: "ok", value: me });
    await pass(1);
    expect(result.current.state).toEqual({ status: "ok", value: loggedOut });
  });

  it("logs out and clears the session without asking again", async () => {
    const me = meOnce();
    let finish: (value: { kind: "ok"; value: undefined }) => void = () => undefined;
    const logout = vi.fn<AuthApi["logout"]>(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { result } = render({ me, logout });
    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "ok", value: pilot });
    });

    let done: Promise<boolean> = Promise.resolve(false);
    act(() => {
      done = result.current.logOut();
    });
    expect(result.current.loggingOut).toBe(true);
    await act(async () => {
      finish({ kind: "ok", value: undefined });
      expect(await done).toBe(true);
    });

    expect(result.current).toMatchObject({
      state: { status: "ok", value: loggedOut },
      loggingOut: false,
    });
    expect(me).toHaveBeenCalledTimes(1);
  });

  it("does not clear a new session when the previous logout finishes", async () => {
    type LogoutResult = Awaited<ReturnType<AuthApi["logout"]>>;
    let finish: (value: LogoutResult) => void = () => undefined;
    const logout = new Promise<LogoutResult>((resolve) => {
      finish = resolve;
    });
    const { result, setApi } = render({ me: meOnce(), logout: () => logout });
    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "ok", value: pilot });
    });

    act(() => {
      void result.current.logOut();
    });
    const next = { ...pilot, session: { ...pilot.session, createdAt: "2026-12-09T12:00:00.000Z" } };
    act(() => {
      setApi({ me: () => Promise.resolve({ kind: "ok", value: next }), logout: vi.fn() });
    });
    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "ok", value: next });
    });
    expect(result.current.loggingOut).toBe(false);

    await act(async () => {
      finish({ kind: "ok", value: undefined });
      await logout;
    });
    expect(result.current.state).toEqual({ status: "ok", value: next });
  });

  it.each([
    ["an error answer", () => Promise.resolve({ kind: "error", code: "forbidden" } as const)],
    ["a rejection", () => Promise.reject(new Error("offline"))],
  ])(
    "keeps the last state when the log out fails with %s (and me fails too)",
    async (_n, logout) => {
      const { result } = render({ me: meOnce(), logout });
      await waitFor(() => {
        expect(result.current.state).toEqual({ status: "ok", value: pilot });
      });

      let ok = true;
      await act(async () => {
        ok = await result.current.logOut();
      });

      expect(ok).toBe(false);
      expect(result.current).toMatchObject({
        state: { status: "ok", value: pilot },
        loggingOut: false,
      });
    },
  );

  it.each([null, "2000-01-01"])(
    "gives no session to use while %s is the accepted version, until the current one is",
    async (acceptedTermsVersion) => {
      const acceptTerms = vi
        .fn<NonNullable<AuthApi["acceptTerms"]>>()
        .mockResolvedValueOnce({ kind: "error", code: "internal" })
        .mockResolvedValue({ kind: "ok", value: undefined });
      const { result } = render({
        me: () => Promise.resolve({ kind: "ok", value: { ...pilot, acceptedTermsVersion } }),
        logout: vi.fn(),
        acceptTerms,
      });
      await waitFor(() => {
        expect(loginSession(result.current.state)).toEqual(pilot.session);
      });
      expect(activeSession(result.current.state)).toBeNull();

      expect(await act(() => result.current.acceptTerms())).toBe(false);
      expect(activeSession(result.current.state)).toBeNull();
      expect(await act(() => result.current.acceptTerms())).toBe(true);
      expect(activeSession(result.current.state)).toEqual(pilot.session);
      expect(acceptTerms).toHaveBeenLastCalledWith(91000001, TERMS_VERSION);
    },
  );

  it("takes a character out of the list only when the server did", async () => {
    const added = { characterId: 2, characterName: "Hauler", scopes: [], loginRequired: false };
    const removeCharacter = vi
      .fn<NonNullable<AuthApi["removeCharacter"]>>()
      .mockResolvedValueOnce({ kind: "error", code: "unavailable" })
      .mockResolvedValue({ kind: "ok", value: undefined });
    const me: AuthApi["me"] = () =>
      Promise.resolve({ kind: "ok", value: { ...pilot, linkedCharacters: [added] } });
    const { result } = render({ me, logout: vi.fn(), removeCharacter });
    await waitFor(() => {
      expect(linkedCharacters(result.current.state)).toEqual([added]);
    });
    expect(await act(() => result.current.removeCharacter(2))).toBe(false);
    expect(linkedCharacters(result.current.state)).toEqual([added]);
    expect(await act(() => result.current.removeCharacter(2))).toBe(true);
    expect(linkedCharacters(result.current.state)).toEqual([]);
    expect(activeSession(result.current.state)).toEqual(pilot.session);
  });

  it("ends the session only when the server deleted the saved data", async () => {
    const deleteSavedData = vi
      .fn<NonNullable<AuthApi["deleteSavedData"]>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ kind: "ok", value: undefined });
    const { result } = render({ me: meOnce(), logout: vi.fn(), deleteSavedData });
    await waitFor(() => {
      expect(activeSession(result.current.state)).toEqual(pilot.session);
    });

    expect(await act(() => result.current.deleteSavedData())).toBe(false);
    expect(result.current.state).toEqual({ status: "ok", value: pilot });
    expect(await act(() => result.current.deleteSavedData())).toBe(true);
    expect(result.current.state).toEqual({ status: "ok", value: loggedOut });
  });
});
