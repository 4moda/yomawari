import { act, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GameClientApi } from "../../application/game-client-api.port";
import { GameClientApiProvider } from "../providers/game-client-api.provider";
import { ONLINE_FRESH_MS, ONLINE_POLL_MS, useOnline } from "./use-online.hook";

const online = vi.fn<GameClientApi["online"]>();
const unused = () => Promise.reject(new Error("not used"));
const api: GameClientApi = { online, setWaypoint: unused, showInformation: unused };

function show(watch: boolean, whileHidden = false) {
  return renderHook(({ ids }) => useOnline(ids, { watch, whileHidden }), {
    initialProps: { ids: [1, 2] },
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(GameClientApiProvider, { api, children }),
  });
}
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const hide = (hidden: boolean) => vi.spyOn(document, "hidden", "get").mockReturnValue(hidden);

beforeEach(() => {
  vi.useFakeTimers();
  online.mockReset();
  online.mockImplementation((id) =>
    Promise.resolve(
      id === 1 ? { kind: "ok", value: { online: false } } : { kind: "error", code: "unavailable" },
    ),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("useOnline", () => {
  it("asks for each character every five minutes while watching", async () => {
    const { result } = show(true);
    await wait(0);
    expect(online.mock.calls).toEqual([[1], [2]]);
    expect(result.current.online.get(1)?.online).toBe(false);
    expect(result.current.online.get(2)?.online).toBeNull();
    online.mockClear();
    await wait(ONLINE_POLL_MS - 1);
    expect(online.mock.calls.filter(([id]) => id === 1)).toHaveLength(0);
    await wait(1);
    expect(online.mock.calls.filter(([id]) => id === 1)).toHaveLength(1);
  });

  it("asks again soon until there is a first answer, unless it is not allowed to", async () => {
    show(true);
    await wait(ONLINE_FRESH_MS * 2);
    expect(online.mock.calls.filter(([id]) => id === 2)).toHaveLength(3);
    online.mockReset().mockResolvedValue({ kind: "error", code: "forbidden" });
    show(true);
    await wait(ONLINE_FRESH_MS * 2);
    expect(online.mock.calls.filter(([id]) => id === 1)).toHaveLength(1);
  });

  it("keeps the last answer that could be told", async () => {
    online.mockResolvedValue({ kind: "ok", value: { online: true } });
    const { result } = show(true);
    await wait(0);
    const { confirmedAt } = result.current.online.get(1) ?? {};
    online.mockResolvedValue({ kind: "ok", value: { online: null } });
    await wait(ONLINE_POLL_MS);
    expect(result.current.online.get(1)).toEqual({ online: null, confirmed: true, confirmedAt });
  });

  it("asks only on request otherwise, and not again for a fresh answer", async () => {
    const { result } = show(false);
    await wait(ONLINE_POLL_MS);
    expect(online).not.toHaveBeenCalled();
    act(result.current.refresh);
    act(result.current.refresh);
    await wait(ONLINE_FRESH_MS);
    expect(online).toHaveBeenCalledTimes(2);
    act(result.current.refresh);
    await wait(0);
    expect(online).toHaveBeenCalledTimes(4);
  });

  it("rests while the page is hidden, unless the alerts need it", async () => {
    hide(true);
    show(true);
    await wait(ONLINE_POLL_MS);
    expect(online).not.toHaveBeenCalled();
    show(true, true);
    await wait(0);
    expect(online).toHaveBeenCalledTimes(2);
  });
});
