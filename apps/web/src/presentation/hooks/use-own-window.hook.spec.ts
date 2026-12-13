import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useOwnWindow } from "./use-own-window.hook";

/** What the hook uses of a window; `closed` counts the calls of its `close`. */
function fakeWindow() {
  const closed = vi.fn();
  const fake = Object.assign(new EventTarget(), {
    document: document.implementation.createHTMLDocument(""),
    close: closed,
  });
  return { window: fake as unknown as Window, closed };
}

function offerPictureInPicture(requestWindow: () => Promise<Window>) {
  vi.stubGlobal("documentPictureInPicture", { requestWindow });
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
});
