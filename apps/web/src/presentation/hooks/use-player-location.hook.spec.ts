import { act, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocationApi } from "../../application/location-api.port";
import { LocationApiProvider } from "../providers/location-api.provider";
import { usePlayerLocation } from "./use-player-location.hook";

type Answer = Awaited<ReturnType<LocationApi["current"]>>;

const jita: Answer = { kind: "ok", value: { status: "located", systemId: 30000142 } };
const perimeter: Answer = { kind: "ok", value: { status: "located", systemId: 30000144 } };
const unavailable: Answer = { kind: "error", code: "unavailable" };

/** Gives the answers in turn, the last one again after that. */
function fakeApi(...answers: Answer[]) {
  let call = 0;
  return {
    current: vi.fn<LocationApi["current"]>(() =>
      Promise.resolve(answers[Math.min(call++, answers.length - 1)] ?? jita),
    ),
  };
}

function show(api: LocationApi, characterId: number | null = 91000001) {
  return renderHook((id: number | null) => usePlayerLocation(id), {
    initialProps: characterId,
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(LocationApiProvider, { api, children }),
  });
}

async function wait(ms: number) {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

function setHidden(hidden: boolean) {
  vi.spyOn(document, "hidden", "get").mockReturnValue(hidden);
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

describe("usePlayerLocation", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("asks at once and then every 7 seconds, following the character", async () => {
    const api = fakeApi(jita, perimeter);
    const { result } = show(api);

    await wait(0);
    expect(result.current).toEqual({ status: "located", systemId: 30000142 });

    await wait(7000);
    expect(result.current).toEqual({ status: "located", systemId: 30000144 });
    expect(api.current).toHaveBeenCalledTimes(2);
  });

  it("keeps the same value while the character stays", async () => {
    const { result } = show(fakeApi(jita));
    await wait(0);
    const first = result.current;

    await wait(14_000);

    expect(result.current).toBe(first);
  });

  it("asks nothing while logged out, and forgets the place on log out", async () => {
    const api = fakeApi(jita);
    const { result, rerender } = show(api, null);
    await wait(60_000);
    expect(api.current).not.toHaveBeenCalled();

    rerender(91000001);
    await wait(0);
    expect(result.current.status).toBe("located");

    rerender(null);
    await wait(60_000);
    expect(result.current).toEqual({ status: "unknown" });
    expect(api.current).toHaveBeenCalledTimes(1);
  });

  it("keeps the last place and waits longer after each failure, up to a minute", async () => {
    const api = fakeApi(jita, unavailable);
    const { result } = show(api);
    await wait(0);
    await wait(7000); // the first failure
    expect(api.current).toHaveBeenCalledTimes(2);

    for (const [ms, calls] of [
      [14_000, 3],
      [28_000, 4],
      [56_000, 5],
      [60_000, 6],
      [60_000, 7],
    ] as const) {
      await wait(ms - 1);
      expect(api.current).toHaveBeenCalledTimes(calls - 1);
      await wait(1);
      expect(api.current).toHaveBeenCalledTimes(calls);
    }
    expect(result.current).toEqual({ status: "located", systemId: 30000142 });
  });

  it("goes back to the usual pace after an answer, also when the call throws", async () => {
    const api = fakeApi(jita);
    api.current.mockRejectedValueOnce(new Error("offline"));
    show(api);
    await wait(14_000);
    expect(api.current).toHaveBeenCalledTimes(2);

    await wait(7000);
    expect(api.current).toHaveBeenCalledTimes(3);
  });

  it.each<[string, Answer, string]>([
    ["a missing scope", { kind: "ok", value: { status: "scopeMissing" } }, "scopeMissing"],
    ["no session", { kind: "error", code: "unauthorized" }, "sessionEnded"],
  ])("stops asking after %s", async (_, answer, status) => {
    const api = fakeApi(answer);
    const { result } = show(api);

    await wait(0);
    setHidden(true);
    setHidden(false);
    await wait(120_000);

    expect(result.current.status).toBe(status);
    expect(api.current).toHaveBeenCalledTimes(1);
  });

  it("pauses while the tab is hidden and asks at once when it shows again", async () => {
    const api = fakeApi(jita);
    show(api);
    await wait(0);

    setHidden(true);
    await wait(60_000);
    expect(api.current).toHaveBeenCalledTimes(1);

    setHidden(false);
    await wait(0);
    expect(api.current).toHaveBeenCalledTimes(2);
  });

  it("goes on from a hidden tab while its own window is open", async () => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    const api = fakeApi(jita);
    renderHook(() => usePlayerLocation(91000001, window), {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(LocationApiProvider, { api, children }),
    });

    await wait(7000);

    expect(api.current).toHaveBeenCalledTimes(2);
  });
});
