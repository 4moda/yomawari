import { createElement, type ReactNode, StrictMode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { JumpBridgesResponse } from "@yomawari/shared/jump-bridges";
import type { JumpBridgesApi } from "../../application/jump-bridges-api.port";
import { JumpBridgesApiProvider } from "../providers/jump-bridges-api.provider";
import { useJumpBridges } from "./use-jump-bridges.hook";

const response = (...pairs: [number, number][]): JumpBridgesResponse => ({
  bridges: pairs.map(([from, to]) => ({ from, to, kind: "jumpBridge" })),
});

function render(api: JumpBridgesApi, characterId: number | null, strict = false) {
  const wrapper = ({ children }: { children: ReactNode }) => {
    const provider = createElement(JumpBridgesApiProvider, { api, children });
    return strict ? createElement(StrictMode, null, provider) : provider;
  };
  return renderHook(({ id }) => useJumpBridges(id), { wrapper, initialProps: { id: characterId } });
}

describe("useJumpBridges", () => {
  it("gives the pairs of system ids once loaded", async () => {
    const api = {
      get: vi.fn(() => Promise.resolve({ kind: "ok", value: response([1, 2], [3, 4]) } as const)),
    };

    const { result } = render(api, 91000001);

    expect(result.current.pairs).toEqual([]);
    await waitFor(() => {
      expect(result.current.pairs).toEqual([
        [1, 2],
        [3, 4],
      ]);
    });
  });

  it.each([
    { name: "replaces", value: response([3, 4]), expected: [[3, 4]] },
    { name: "clears", value: response(), expected: [] },
    { name: "keeps on failure", value: null, expected: [[1, 2]] },
  ])("$name saved links after a single automatic sync", async ({ value, expected }) => {
    const sync = vi.fn(() => {
      if (value === null) return Promise.reject(new Error("offline"));
      return Promise.resolve({ kind: "ok", value } as const);
    });
    const { result, rerender } = render(
      {
        get: () => Promise.resolve({ kind: "ok", value: { ...response([1, 2]), syncDue: true } }),
        sync,
      },
      91000001,
      true,
    );
    await waitFor(() => {
      expect(sync).toHaveBeenCalledWith(91000001);
    });
    rerender({ id: 91000001 });
    expect(sync).toHaveBeenCalledOnce();
    expect(result.current.pairs).toEqual(expected);
    // Out of date: a link may be missing.
    expect(result.current.status).toBe(value === null ? "failed" : "ok");
  });

  it.each([
    [
      "the last sync is recent",
      { kind: "ok", value: { ...response([1, 2]), syncDue: false } },
      [[1, 2]],
    ],
    ["the saved links cannot be read", { kind: "error", code: "internal" }, []],
  ] as const)("does not sync when %s", async (_name, answer, expected) => {
    const get = vi.fn<JumpBridgesApi["get"]>(() => Promise.resolve(answer));
    const sync = vi.fn<NonNullable<JumpBridgesApi["sync"]>>();
    const { result } = render({ get, sync }, 91000001);

    await act(async () => {
      await Promise.resolve();
    });
    expect(get).toHaveBeenCalledOnce();
    expect(result.current.pairs).toEqual(expected);
    expect(sync).not.toHaveBeenCalled();
  });

  it("loads nothing while logged out", () => {
    const api = { get: vi.fn<JumpBridgesApi["get"]>() };

    const { result } = render(api, null);

    expect(result.current.pairs).toEqual([]);
    expect(api.get).not.toHaveBeenCalled();
  });

  it.each([
    [
      "an unauthorized answer",
      () => Promise.resolve({ kind: "error", code: "unauthorized" } as const),
    ],
    ["an error answer", () => Promise.resolve({ kind: "error", code: "internal" } as const)],
    ["a rejection", () => Promise.reject(new Error("offline"))],
  ])("stays empty after %s", async (_name, get) => {
    const spy = vi.fn(get);
    const { result } = render({ get: spy }, 91000001);

    await waitFor(() => {
      expect(spy).toHaveBeenCalled();
    });
    await Promise.resolve();
    expect(result.current.pairs).toEqual([]);
  });

  it("asks again for a new character and drops the old one's bridges at once", async () => {
    const api = {
      get: vi
        .fn<JumpBridgesApi["get"]>()
        .mockResolvedValueOnce({ kind: "ok", value: response([1, 2]) })
        .mockResolvedValueOnce({ kind: "ok", value: response([5, 6]) }),
    };
    const { result, rerender } = render(api, 91000001);
    await waitFor(() => {
      expect(result.current.pairs).toEqual([[1, 2]]);
    });

    rerender({ id: 91000002 });
    expect(result.current.pairs).toEqual([]);
    await waitFor(() => {
      expect(result.current.pairs).toEqual([[5, 6]]);
    });
  });

  it("is empty again after the log out", async () => {
    const api = {
      get: vi.fn(() => Promise.resolve({ kind: "ok", value: response([1, 2]) } as const)),
    };
    const { result, rerender } = render(api, 91000001);
    await waitFor(() => {
      expect(result.current.pairs).toEqual([[1, 2]]);
    });

    rerender({ id: null });

    expect(result.current.pairs).toEqual([]);
  });

  it("drops an answer that arrives after the character changed", async () => {
    let late: (value: { kind: "ok"; value: JumpBridgesResponse }) => void = () => undefined;
    const api = {
      get: vi
        .fn<JumpBridgesApi["get"]>()
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              late = resolve;
            }),
        )
        .mockResolvedValueOnce({ kind: "ok", value: response([5, 6]) }),
    };
    const { result, rerender } = render(api, 91000001);

    rerender({ id: 91000002 });
    await waitFor(() => {
      expect(result.current.pairs).toEqual([[5, 6]]);
    });
    late({ kind: "ok", value: response([1, 2]) });
    await Promise.resolve();

    expect(result.current.pairs).toEqual([[5, 6]]);
  });

  it("works under StrictMode, which runs the effect twice", async () => {
    const api = {
      get: vi.fn(() => Promise.resolve({ kind: "ok", value: response([1, 2]) } as const)),
    };

    const { result } = render(api, 91000001, true);

    await waitFor(() => {
      expect(result.current.pairs).toEqual([[1, 2]]);
    });
  });
});
