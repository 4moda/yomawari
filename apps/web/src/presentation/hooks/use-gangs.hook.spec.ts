import { createElement, type ReactNode, StrictMode } from "react";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { GangDto, GangsResponse } from "@yomawari/shared/threat";
import type { ThreatApi } from "../../application/threat-api.port";
import { ThreatApiProvider } from "../providers/threat-api.provider";
import { useGangs } from "./use-gangs.hook";

const gang: GangDto = {
  id: "gang-1",
  memberCount: 5,
  memberIds: [1, 2, 3, 4, 5],
  lastSystemId: 30002813,
  lastSystemName: "Tama",
  lastSeenAt: "2026-12-09T09:30:00.000Z",
  lastSource: "killmail",
  capabilities: ["interdictor"],
  confidence: 0.85,
  sightings: [
    {
      systemId: 30002813,
      systemName: "Tama",
      observedAt: "2026-12-09T09:30:00.000Z",
      source: "killmail",
    },
  ],
};

function render(api: ThreatApi, enabled: boolean, strict = false) {
  const wrapper = ({ children }: { children: ReactNode }) => {
    const provider = createElement(ThreatApiProvider, { api, children });
    return strict ? createElement(StrictMode, null, provider) : provider;
  };
  const initialProps: { on: boolean; character?: number | null } = { on: enabled };
  return renderHook(({ on, character = 1 }: typeof initialProps) => useGangs(on, character), {
    wrapper,
    initialProps,
  });
}

describe("useGangs", () => {
  it("stays idle and fetches nothing while disabled", () => {
    const api = { gangs: vi.fn<ThreatApi["gangs"]>() };

    const { result } = render(api, false);

    expect(result.current.status).toBe("idle");
    expect(result.current.gangs).toEqual([]);
    expect(api.gangs).not.toHaveBeenCalled();
  });

  it("loads active gangs when enabled", async () => {
    const api = {
      gangs: vi.fn(() =>
        Promise.resolve({
          kind: "ok",
          value: { gangs: [gang], observedAt: "2026-12-09T09:35:00.000Z" },
        } as const),
      ),
    };

    const { result } = render(api, true);

    expect(result.current.status).toBe("loading");
    expect(result.current.gangs).toEqual([]);
    await waitFor(() => {
      expect(result.current.status).toBe("ok");
    });
    expect(result.current).toEqual({
      status: "ok",
      observedAt: "2026-12-09T09:35:00.000Z",
      gangs: [gang],
    });
  });

  it.each([
    [
      "an unavailable answer",
      () => Promise.resolve({ kind: "error", code: "unavailable" } as const),
    ],
    ["an error answer", () => Promise.resolve({ kind: "error", code: "internal" } as const)],
    ["a rejection", () => Promise.reject(new Error("offline"))],
  ])("reports failed with an empty list after %s", async (_name, gangs) => {
    const spy = vi.fn(gangs);
    const { result } = render({ gangs: spy }, true);

    await waitFor(() => {
      expect(result.current.status).toBe("failed");
    });
    expect(result.current.gangs).toEqual([]);
  });

  it("returns idle when disabled and drops late answers", async () => {
    let late: (value: { kind: "ok"; value: GangsResponse }) => void = () => undefined;
    const api = {
      gangs: vi.fn<ThreatApi["gangs"]>(
        () =>
          new Promise((resolve) => {
            late = resolve;
          }),
      ),
    };
    const { result, rerender } = render(api, true);
    expect(result.current.status).toBe("loading");

    rerender({ on: false });
    expect(result.current.status).toBe("idle");
    late({ kind: "ok", value: { gangs: [gang], observedAt: "2026-12-09T09:35:00.000Z" } });
    await Promise.resolve();
    expect(result.current.status).toBe("idle");
    expect(result.current.gangs).toEqual([]);
  });

  it("asks again for another login, and never shows it the gangs of the one before", async () => {
    const api = {
      gangs: vi.fn(() =>
        Promise.resolve({
          kind: "ok",
          value: { gangs: [gang], observedAt: "2026-12-09T09:35:00.000Z" },
        } as const),
      ),
    };
    const { result, rerender } = render(api, true);
    await waitFor(() => {
      expect(result.current.status).toBe("ok");
    });
    expect(api.gangs).toHaveBeenNthCalledWith(1, 1);

    rerender({ on: true, character: 2 });
    await waitFor(() => {
      expect(result.current.status).toBe("ok");
    });
    expect(api.gangs).toHaveBeenNthCalledWith(2, 2);

    rerender({ on: true, character: null });

    expect(result.current.gangs).toEqual([]);
    await waitFor(() => {
      expect(result.current.status).toBe("ok");
    });
    expect(api.gangs).toHaveBeenCalledTimes(3);
    expect(api.gangs).toHaveBeenNthCalledWith(3, undefined);
  });

  it("works under StrictMode, which runs the effect twice", async () => {
    const api = {
      gangs: vi.fn(() =>
        Promise.resolve({
          kind: "ok",
          value: { gangs: [gang], observedAt: "2026-12-09T09:35:00.000Z" },
        } as const),
      ),
    };

    const { result } = render(api, true, true);

    await waitFor(() => {
      expect(result.current.status).toBe("ok");
    });
    expect(result.current.gangs).toEqual([gang]);
  });
});
