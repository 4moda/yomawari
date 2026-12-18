import { act, renderHook, waitFor } from "@testing-library/react";
import type { AuthSession } from "@yomawari/shared/auth";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthApi } from "../../application/auth-api.port";
import type { LocationApi } from "../../application/location-api.port";
import { LocationApiProvider } from "../providers/location-api.provider";
import { usePilotLocation } from "./use-pilot-location.hook";

const session: AuthSession = {
  characterId: 90000001,
  characterName: "Test Pilot",
  scopes: [],
  createdAt: "2026-01-01T00:00:00Z",
  expiresAt: "2026-02-01T00:00:00Z",
};

function setup() {
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const me = vi.fn<AuthApi["me"]>().mockResolvedValue({
    kind: "ok",
    value: { loginAvailable: true, rosterAvailable: true, session, selectionGeneration: 0 },
  });
  const auth: Pick<AuthApi, "me"> = { me };
  const current = vi.fn<LocationApi["current"]>();
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(LocationApiProvider, { api: { current }, children });
  const setVisibility = async (value: DocumentVisibilityState) => {
    visibility.mockReturnValue(value);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });
  };
  return { auth, current, me, wrapper, setVisibility };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("local pilot Location snapshots", () => {
  it("discards the old actor proof immediately if the map shell stays mounted through ABA", async () => {
    const { current, auth, wrapper } = setup();
    const other = { ...session, characterId: 90000002 };
    let finishBravo = () => {};
    current
      .mockResolvedValueOnce({ kind: "ok", value: { systemId: 30000142 } })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishBravo = () => {
              resolve({ kind: "ok", value: { systemId: 30002187 } });
            };
          }),
      )
      .mockResolvedValueOnce({ kind: "ok", value: { systemId: 30000143 } });
    const hook = renderHook(
      ({ actor, generation }) => usePilotLocation(actor, generation, false, auth),
      { wrapper, initialProps: { actor: session, generation: 0 } },
    );
    await waitFor(() => {
      expect(hook.result.current.location).toMatchObject({ systemId: 30000142 });
    });
    hook.rerender({ actor: other, generation: 1 });
    expect(hook.result.current.location.kind).toBe("waiting");
    hook.rerender({ actor: session, generation: 2 });
    expect(hook.result.current.location.kind).toBe("waiting");
    await waitFor(() => {
      expect(hook.result.current.location).toMatchObject({ systemId: 30000143 });
    });
    await act(async () => {
      finishBravo();
      await Promise.resolve();
    });
    expect(hook.result.current.location).toMatchObject({ systemId: 30000143 });
  });

  it("discards a delayed earlier result even on the same mounted browser document", async () => {
    const { current, auth, wrapper, setVisibility, me } = setup();
    let older = () => {};
    current.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          older = () => {
            resolve({ kind: "ok", value: { systemId: 30000142 } });
          };
        }),
    );
    current.mockResolvedValueOnce({ kind: "ok", value: { systemId: 30002187 } });
    const hook = renderHook(() => usePilotLocation(session, 0, false, auth), { wrapper });
    expect(hook.result.current.location.kind).toBe("waiting");

    await setVisibility("hidden");
    expect(hook.result.current.location.kind).toBe("waiting");
    expect(me).not.toHaveBeenCalled();

    await setVisibility("visible");
    await waitFor(() => {
      expect(hook.result.current.location).toMatchObject({ kind: "located", systemId: 30002187 });
    });
    expect(me).toHaveBeenCalledOnce();
    expect(current).toHaveBeenCalledTimes(2);

    await act(async () => {
      older();
      await Promise.resolve();
    });
    expect(hook.result.current.location).toMatchObject({ kind: "located", systemId: 30002187 });
  });

  it("keeps a verified selection available when Location itself fails", async () => {
    const { current, auth, wrapper, setVisibility } = setup();
    current.mockRejectedValue(new Error("Location API offline"));
    const hook = renderHook(() => usePilotLocation(session, 0, false, auth), { wrapper });
    await waitFor(() => {
      expect(hook.result.current).toMatchObject({
        location: { kind: "unknown" },
        selectionVerified: true,
      });
    });
    await setVisibility("hidden");
    expect(hook.result.current.selectionVerified).toBe(false);
    await setVisibility("visible");
    expect(hook.result.current).toMatchObject({
      location: { kind: "unknown" },
      selectionVerified: true,
    });
  });

  it("clears Location before switching and keeps it unknown if visibility auth cannot be read", async () => {
    const { current, auth, wrapper, setVisibility, me } = setup();
    current.mockResolvedValue({ kind: "ok", value: { systemId: 30000142 } });
    const hook = renderHook(({ switching }) => usePilotLocation(session, 0, switching, auth), {
      initialProps: { switching: false },
      wrapper,
    });
    await waitFor(() => {
      expect(hook.result.current.location.kind).toBe("located");
    });
    hook.rerender({ switching: true });
    expect(hook.result.current.location.kind).toBe("waiting");
    expect(current).toHaveBeenCalledOnce();
    hook.rerender({ switching: false });
    await waitFor(() => {
      expect(hook.result.current.location.kind).toBe("located");
    });
    me.mockRejectedValueOnce(new Error("unavailable"));
    await setVisibility("hidden");
    expect(hook.result.current.location.kind).toBe("waiting");
    await setVisibility("visible");
    expect(hook.result.current.location.kind).toBe("unknown");
    expect(hook.result.current.selectionVerified).toBe(false);
    expect(current).toHaveBeenCalledTimes(2);
  });
});
