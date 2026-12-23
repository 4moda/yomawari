import { createElement, type ReactNode, StrictMode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DiplomacyRelation, SovereigntyRelationsResponse } from "@yomawari/shared/diplomacy";
import type { DiplomacyApi } from "../../application/diplomacy-api.port";
import { DiplomacyApiProvider } from "../providers/diplomacy-api.provider";
import { useSovereignty } from "./use-sovereignty.hook";

function response(
  personalized: boolean,
  ...entries: [number, DiplomacyRelation][]
): SovereigntyRelationsResponse {
  return {
    personalized,
    systems: entries.map(([systemId, relation]) => ({ systemId, relation })),
  };
}

function render(api: DiplomacyApi, enabled: boolean, characterId: number | null, strict = false) {
  const wrapper = ({ children }: { children: ReactNode }) => {
    const provider = createElement(DiplomacyApiProvider, { api, children });
    return strict ? createElement(StrictMode, null, provider) : provider;
  };
  return renderHook(({ on, id }) => useSovereignty(on, id), {
    wrapper,
    initialProps: { on: enabled, id: characterId },
  });
}

describe("useSovereignty", () => {
  it("is null and fetches nothing while disabled", () => {
    const api = {
      holder: vi.fn<DiplomacyApi["holder"]>(),
      sovereignty: vi.fn<DiplomacyApi["sovereignty"]>(),
    };

    const { result } = render(api, false, 91000001);

    expect(result.current).toBeNull();
    expect(api.sovereignty).not.toHaveBeenCalled();
  });

  it("loads sovereignty relations when enabled (even while logged out)", async () => {
    const api = {
      holder: vi.fn<DiplomacyApi["holder"]>(),
      sovereignty: vi.fn(() =>
        Promise.resolve({
          kind: "ok",
          value: response(false, [30004759, "neutral"]),
        } as const),
      ),
    };

    const { result } = render(api, true, null);

    expect(result.current).toBeNull();
    await waitFor(() => {
      expect(result.current).not.toBeNull();
    });
    expect(result.current).toEqual({
      personalized: false,
      relations: new Map([[30004759, "neutral"]]),
    });
  });

  it.each([
    [
      "an unavailable answer",
      () => Promise.resolve({ kind: "error", code: "unavailable" } as const),
    ],
    ["an error answer", () => Promise.resolve({ kind: "error", code: "internal" } as const)],
    ["a rejection", () => Promise.reject(new Error("offline"))],
  ])("stays null after %s", async (_name, sovereignty) => {
    const spy = vi.fn(sovereignty);
    const holder = vi.fn<DiplomacyApi["holder"]>();
    const { result } = render({ sovereignty: spy, holder }, true, 91000001);

    await act(async () => {});
    expect(spy).toHaveBeenCalledTimes(1);
    expect(result.current).toBeNull();
  });

  it("re-fetches when the character changes and drops the old relations immediately", async () => {
    const api = {
      holder: vi.fn<DiplomacyApi["holder"]>(),
      sovereignty: vi
        .fn<DiplomacyApi["sovereignty"]>()
        .mockResolvedValueOnce({
          kind: "ok",
          value: response(true, [30004759, "friendly"]),
        })
        .mockResolvedValueOnce({
          kind: "ok",
          value: response(false, [30004759, "neutral"]),
        }),
    };
    const { result, rerender } = render(api, true, 91000001);
    await waitFor(() => {
      expect(result.current).not.toBeNull();
    });
    expect(result.current?.relations.get(30004759)).toBe("friendly");

    // Logging out changes characterId to null: drop friendly immediately and load neutral.
    rerender({ on: true, id: null });
    expect(result.current).toBeNull();
    await waitFor(() => {
      expect(result.current).not.toBeNull();
    });
    expect(result.current?.relations.get(30004759)).toBe("neutral");
  });

  it("is null when disabled after loading", async () => {
    const api = {
      holder: vi.fn<DiplomacyApi["holder"]>(),
      sovereignty: vi.fn(() =>
        Promise.resolve({
          kind: "ok",
          value: response(true, [30004759, "hostile"]),
        } as const),
      ),
    };
    const { result, rerender } = render(api, true, 91000001);
    await waitFor(() => {
      expect(result.current).not.toBeNull();
    });

    rerender({ on: false, id: 91000001 });
    expect(result.current).toBeNull();
  });

  it("drops an answer that arrives after the character changed", async () => {
    let late: (value: { kind: "ok"; value: SovereigntyRelationsResponse }) => void = () =>
      undefined;
    const api = {
      holder: vi.fn<DiplomacyApi["holder"]>(),
      sovereignty: vi
        .fn<DiplomacyApi["sovereignty"]>()
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              late = resolve;
            }),
        )
        .mockResolvedValueOnce({
          kind: "ok",
          value: response(true, [30004759, "hostile"]),
        }),
    };
    const { result, rerender } = render(api, true, 91000001);

    rerender({ on: true, id: 91000002 });
    await waitFor(() => {
      expect(result.current).not.toBeNull();
    });
    late({ kind: "ok", value: response(true, [30004759, "friendly"]) });
    await Promise.resolve();

    expect(result.current?.relations.get(30004759)).toBe("hostile");
  });

  it("asks again when the standing of the character is read", async () => {
    let revision = 0;
    let notify: () => void = () => undefined;
    const sovereignty = vi.fn<DiplomacyApi["sovereignty"]>(() =>
      Promise.resolve({
        kind: "ok",
        value: response(revision > 0, [30004759, revision > 0 ? "hostile" : "neutral"]),
      }),
    );
    const api: DiplomacyApi = {
      holder: vi.fn<DiplomacyApi["holder"]>(),
      sovereignty,
      getStandingRevision: () => revision,
      subscribeToStanding: (listener) => {
        notify = listener;
        return () => undefined;
      },
    };
    const { result } = render(api, true, 91000001);
    await waitFor(() => {
      expect(result.current?.personalized).toBe(false);
    });

    act(() => {
      revision = 1;
      notify();
    });
    await waitFor(() => {
      expect(result.current?.relations.get(30004759)).toBe("hostile");
    });
    expect(result.current?.personalized).toBe(true);
    expect(sovereignty.mock.calls).toEqual([[91000001], [91000001]]);
  });

  it("works under StrictMode, which runs the effect twice", async () => {
    const api = {
      holder: vi.fn<DiplomacyApi["holder"]>(),
      sovereignty: vi.fn(() =>
        Promise.resolve({
          kind: "ok",
          value: response(true, [30004759, "friendly"]),
        } as const),
      ),
    };

    const { result } = render(api, true, 91000001, true);

    await waitFor(() => {
      expect(result.current).not.toBeNull();
    });
    expect(result.current?.relations.get(30004759)).toBe("friendly");
  });
});
