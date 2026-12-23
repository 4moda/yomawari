import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CLOSED_CHECK_MS, pollTimer, useOwnWindow } from "./use-own-window.hook";

/** What the hook uses of a window; `closed` counts the calls of its `close`. */
function fakeWindow() {
  const closed = vi.fn();
  const fake = Object.assign(new EventTarget(), {
    document: document.implementation.createHTMLDocument(""),
    close: closed,
    closed: false,
  });
  const gone = () => {
    fake.closed = true;
  };
  return { window: fake as unknown as Window, closed, gone };
}

function offerPictureInPicture(requestWindow: () => Promise<Window>) {
  vi.stubGlobal("documentPictureInPicture", { requestWindow });
}

function deferredWindow() {
  let resolve!: (value: Window) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<Window>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

async function open(result: { current: ReturnType<typeof useOwnWindow> }) {
  let opened = false;
  await act(async () => {
    opened = await result.current.open();
  });
  return opened;
}

describe("useOwnWindow", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.head.replaceChildren();
  });

  it("opens a Picture-in-Picture window with the page's title and styles", async () => {
    document.head.innerHTML = "<style>p { margin: 0px; }</style><style>a { color: red; }</style>";
    const { window: own } = fakeWindow();
    offerPictureInPicture(() => Promise.resolve(own));
    const popup = vi.spyOn(window, "open");
    const { result } = renderHook(() => useOwnWindow("Reports"));

    expect(await open(result)).toBe(true);

    expect(result.current.window).toBe(own);
    expect(popup).not.toHaveBeenCalled();
    expect(own.document.title).toBe("Reports");
    const styles = own.document.head.querySelector("style")?.textContent ?? "";
    expect(styles).toMatch(/p \{\s*margin: 0px;\s*\}/);
    expect(styles).toMatch(/a \{\s*color: red;\s*\}/);
  });

  it("follows the page's theme, also while the window is open", async () => {
    document.documentElement.dataset["theme"] = "light";
    const { window: own } = fakeWindow();
    offerPictureInPicture(() => Promise.resolve(own));
    const { result } = renderHook(() => useOwnWindow("Reports"));
    await open(result);
    expect(own.document.documentElement.dataset["theme"]).toBe("light");

    document.documentElement.dataset["theme"] = "dark";

    await vi.waitFor(() => {
      expect(own.document.documentElement.dataset["theme"]).toBe("dark");
    });
    delete document.documentElement.dataset["theme"];
  });

  it("opens a popup where there is no Picture-in-Picture", async () => {
    const { window: own } = fakeWindow();
    const popup = vi.spyOn(window, "open").mockReturnValue(own);
    const { result } = renderHook(() => useOwnWindow("Reports"));

    await open(result);

    expect(popup).toHaveBeenCalledWith("", "", "popup,width=360,height=640");
    expect(result.current.window).toBe(own);
  });

  it("says when no window opened", async () => {
    offerPictureInPicture(() => Promise.reject(new Error("not allowed")));
    vi.spyOn(window, "open").mockReturnValue(null);
    const { result } = renderHook(() => useOwnWindow("Reports"));

    expect(await open(result)).toBe(false);
    expect(result.current.window).toBeNull();
  });

  it("is done with a window that closes, that it closes, and closes it with the page", async () => {
    const first = fakeWindow();
    const second = fakeWindow();
    const third = fakeWindow();
    const requestWindow = vi.fn<() => Promise<Window>>();
    requestWindow.mockResolvedValueOnce(first.window).mockResolvedValueOnce(second.window);
    requestWindow.mockResolvedValueOnce(third.window);
    offerPictureInPicture(requestWindow);
    const { result } = renderHook(() => useOwnWindow("Reports"));

    await open(result);
    act(() => {
      first.window.dispatchEvent(new Event("pagehide")); // the reader closed it
    });
    expect(result.current.window).toBeNull();

    await open(result);
    act(() => {
      result.current.close();
    });
    expect(second.closed).toHaveBeenCalled();
    expect(result.current.window).toBeNull();

    await open(result);
    window.dispatchEvent(new Event("pagehide"));
    expect(third.closed).toHaveBeenCalled();
  });

  it("closes a Picture-in-Picture window that arrives after the owner unmounts", async () => {
    const late = fakeWindow();
    const deferred = deferredWindow();
    offerPictureInPicture(() => deferred.promise);
    const { result, unmount } = renderHook(() => useOwnWindow("Reports"));

    const pending = result.current.open();
    unmount();
    deferred.resolve(late.window);

    await expect(pending).resolves.toBe(false);
    expect(late.closed).toHaveBeenCalledOnce();
    expect(late.window.document.title).toBe("");
  });

  it("does not open a fallback popup after leaving and can reopen on browser return", async () => {
    const first = deferredWindow();
    const next = fakeWindow();
    const requestWindow = vi.fn<() => Promise<Window>>();
    requestWindow.mockReturnValueOnce(first.promise).mockResolvedValueOnce(next.window);
    offerPictureInPicture(requestWindow);
    const popup = vi.spyOn(window, "open");
    const { result } = renderHook(() => useOwnWindow("Reports"));

    const pending = result.current.open();
    window.dispatchEvent(new Event("pagehide"));
    window.dispatchEvent(new Event("pageshow"));
    first.reject(new Error("not allowed"));

    await expect(pending).resolves.toBe(false);
    expect(popup).not.toHaveBeenCalled();
    expect(await open(result)).toBe(true);
    expect(result.current.window).toBe(next.window);
  });

  it("is done with a window that went without telling", async () => {
    vi.useFakeTimers();
    const own = fakeWindow();
    offerPictureInPicture(() => Promise.resolve(own.window));
    const { result } = renderHook(() => useOwnWindow("Reports"));
    await open(result);

    await act(() => vi.advanceTimersByTimeAsync(CLOSED_CHECK_MS));
    expect(result.current.window).toBe(own.window);
    own.gone();
    await act(() => vi.advanceTimersByTimeAsync(CLOSED_CHECK_MS));

    expect(result.current.window).toBeNull();
    vi.useRealTimers();
  });
});

describe("pollTimer", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("runs on the page's timers while visible, on the window's while hidden", () => {
    vi.useFakeTimers();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const there = vi.fn((run: () => void, ms: number) => window.setTimeout(run, ms));
    const own = {
      setTimeout: there,
      clearTimeout: (id: number) => {
        window.clearTimeout(id);
      },
    } as unknown as Window;
    const run = vi.fn();
    const timer = pollTimer(own, run);

    timer.start(10_000);
    expect(there).not.toHaveBeenCalled();
    vi.advanceTimersByTime(4_000);

    hidden.mockReturnValue(true);
    timer.move();
    expect(there).toHaveBeenLastCalledWith(expect.any(Function), 6_000);
    vi.advanceTimersByTime(6_000);
    expect(run).toHaveBeenCalledTimes(1);
    expect(timer.pending()).toBe(false);
  });

  it("is wanted only by a visible tab or an open window", () => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);

    expect(pollTimer(null, vi.fn()).wanted()).toBe(false);
    expect(pollTimer(window, vi.fn()).wanted()).toBe(true);
  });

  it("goes to the background timer while hidden, also with nothing but it to see the answers", () => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    const ticks: (() => void)[] = [];
    const stop = vi.fn();
    const background = {
      start: vi.fn((tick: () => void) => {
        ticks.push(tick);
        return stop;
      }),
    };
    const run = vi.fn();
    const timer = pollTimer(null, run, background);
    expect(timer.wanted()).toBe(true);

    timer.start(10_000);
    expect(background.start).toHaveBeenCalledWith(expect.any(Function), 10_000);
    expect(timer.pending()).toBe(true);

    // Once only, though the timer repeats.
    ticks[0]?.();
    expect(run).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledOnce();
    expect(timer.pending()).toBe(false);
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
  });
});
