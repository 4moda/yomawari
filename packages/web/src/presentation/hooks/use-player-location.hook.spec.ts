import { act, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocationApi } from "../../application/location-api.port";
import { LocationApiProvider } from "../providers/location-api.provider";
import { LOCATION_POLL_MS, LOCATION_RETRY_MS, usePlayerLocation } from "./use-player-location.hook";

type Answer = Awaited<ReturnType<LocationApi["current"]>>;

const jita: Answer = { kind: "ok", value: { systemId: 30000142 } };
const perimeter: Answer = { kind: "ok", value: { systemId: 30000144 } };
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
  return renderHook(
    (id: number | null) =>
      usePlayerLocation({ characterId: id, folder: null, ready: true, systems: null }).location,
    {
      initialProps: characterId,
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(LocationApiProvider, { api, children }),
    },
  );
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

  it("waits for the first observation, even when it ends without a location", async () => {
    const api = fakeApi(unavailable);
    const { result, rerender } = renderHook(
      (ready: boolean) =>
        usePlayerLocation({ characterId: 91000001, folder: null, ready, systems: null }),
      {
        initialProps: false,
        wrapper: ({ children }: { children: ReactNode }) =>
          createElement(LocationApiProvider, { api, children }),
      },
    );
    expect(result.current.pending).toBe(true);
    rerender(true);
    expect(result.current.pending).toBe(true);
    await wait(0);
    expect(result.current.pending).toBe(false);
    expect(result.current.location.status).toBe("unknown");
  });

  it("asks at once and then every five minutes, following the character", async () => {
    const api = fakeApi(jita, perimeter);
    const { result } = show(api);

    await wait(0);
    expect(result.current).toMatchObject({ status: "located", source: "esi", systemId: 30000142 });

    await wait(LOCATION_POLL_MS);
    expect(result.current).toMatchObject({ status: "located", source: "esi", systemId: 30000144 });
    expect(api.current).toHaveBeenCalledTimes(2);
  });

  it("does not restart the ESI fallback when map data loads without a Local folder", async () => {
    const api = fakeApi(jita);
    const { result, rerender } = renderHook(
      (systems: ReadonlyMap<string, number> | null) =>
        usePlayerLocation({ characterId: 91000001, folder: null, ready: true, systems }),
      {
        initialProps: null as ReadonlyMap<string, number> | null,
        wrapper: ({ children }: { children: ReactNode }) =>
          createElement(LocationApiProvider, { api, children }),
      },
    );
    await wait(2_000);
    const first = result.current.location;

    rerender(new Map([["Jita", 30000142]]));
    await wait(0);
    expect(result.current.location).toBe(first);
    expect(api.current).toHaveBeenCalledTimes(1);
    await wait(LOCATION_POLL_MS - 2_000);
    expect(api.current).toHaveBeenCalledTimes(2);
  });

  it("records when a new ESI observation was received in the same system", async () => {
    const { result } = show(fakeApi(jita));
    await wait(0);
    const first = Date.now();
    expect(result.current).toMatchObject({ observedAt: first });
    await wait(LOCATION_POLL_MS);
    expect(result.current).toMatchObject({ observedAt: first + LOCATION_POLL_MS });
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

  it("discards a pending ESI answer from the prior session of the same character", async () => {
    let answerPrevious: (answer: Answer) => void = () => undefined;
    const previous = new Promise<Answer>((resolve) => {
      answerPrevious = resolve;
    });
    const api = fakeApi(perimeter);
    api.current.mockReturnValueOnce(previous);
    const { result, rerender } = renderHook(
      (sessionStartedAt: string) =>
        usePlayerLocation({
          characterId: 91000001,
          sessionStartedAt,
          folder: null,
          ready: true,
          systems: null,
        }).location,
      {
        initialProps: "old",
        wrapper: ({ children }: { children: ReactNode }) =>
          createElement(LocationApiProvider, { api, children }),
      },
    );
    rerender("new");
    await wait(0);
    expect(result.current).toMatchObject({ systemId: 30000144 });
    await act(async () => {
      answerPrevious(jita);
      await previous;
    });
    expect(result.current).toMatchObject({ systemId: 30000144 });
  });

  it("clears a failed observation and retries at the five-minute cadence", async () => {
    const api = fakeApi(jita, unavailable, jita);
    const { result } = show(api);
    await wait(0);
    await wait(LOCATION_POLL_MS - 1);
    expect(api.current).toHaveBeenCalledTimes(1);
    await wait(1);
    expect(result.current).toEqual({ status: "unknown" });
    await wait(LOCATION_POLL_MS);
    expect(api.current).toHaveBeenCalledTimes(3);
    expect(result.current.status).toBe("located");
  });

  it.each<[string, Answer, string]>([
    [
      "a missing scope",
      { kind: "error", code: "forbidden", reason: "scopeMissing" },
      "scopeMissing",
    ],
    ["no session", { kind: "error", code: "unauthorized" }, "sessionEnded"],
    ["another character's session", { kind: "error", code: "forbidden" }, "sessionEnded"],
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

  it("asks ESI again soon after it did not answer", async () => {
    const api = fakeApi({ kind: "error", code: "unavailable" });
    show(api);
    await wait(LOCATION_RETRY_MS - 1);
    expect(api.current).toHaveBeenCalledTimes(1);
    await wait(1);
    expect(api.current).toHaveBeenCalledTimes(2);
  });

  it("retains the ESI deadline after a short absence and checks once after an overdue return", async () => {
    const api = fakeApi(jita);
    show(api);
    await wait(0);

    setHidden(true);
    await wait(60_000);
    expect(api.current).toHaveBeenCalledTimes(1);

    setHidden(false);
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await wait(LOCATION_POLL_MS - 60_001);
    expect(api.current).toHaveBeenCalledTimes(1);
    await wait(1);
    expect(api.current).toHaveBeenCalledTimes(2);

    setHidden(true);
    await wait(LOCATION_POLL_MS * 2);
    expect(api.current).toHaveBeenCalledTimes(2);
    setHidden(false);
    await wait(0);
    expect(api.current).toHaveBeenCalledTimes(3);
  });

  it("keeps the ESI deadline when the feed gets its own window", async () => {
    const api = fakeApi(jita);
    const { rerender } = renderHook(
      (ownWindow: Window | null) =>
        usePlayerLocation({
          characterId: 91000001,
          folder: null,
          ready: true,
          systems: null,
          ownWindow,
        }),
      {
        initialProps: null as Window | null,
        wrapper: ({ children }: { children: ReactNode }) =>
          createElement(LocationApiProvider, { api, children }),
      },
    );
    await wait(30_000);
    rerender(window);
    await wait(LOCATION_POLL_MS - 30_001);
    expect(api.current).toHaveBeenCalledTimes(1);
    await wait(1);
    expect(api.current).toHaveBeenCalledTimes(2);
  });

  it("goes on from a hidden tab while its own window is open", async () => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    const api = fakeApi(jita);
    renderHook(
      () =>
        usePlayerLocation({
          characterId: 91000001,
          folder: null,
          ready: true,
          systems: null,
          ownWindow: window,
        }),
      {
        wrapper: ({ children }: { children: ReactNode }) =>
          createElement(LocationApiProvider, { api, children }),
      },
    );

    await wait(LOCATION_POLL_MS);

    expect(api.current).toHaveBeenCalledTimes(2);
  });
});
