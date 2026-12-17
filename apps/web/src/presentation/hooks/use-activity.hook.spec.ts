import { createElement, type ReactNode, StrictMode } from "react";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SystemActivityDto, SystemActivityResponse } from "@yomawari/shared/activity";
import type { ActivityApi } from "../../application/activity-api.port";
import { ActivityApiProvider } from "../providers/activity-api.provider";
import { useActivity } from "./use-activity.hook";

function entry(
  systemId: number,
  counts: Partial<Omit<SystemActivityDto, "systemId">> = {},
): SystemActivityDto {
  return {
    systemId,
    shipJumps: counts.shipJumps ?? 0,
    shipKills: counts.shipKills ?? 0,
    podKills: counts.podKills ?? 0,
    npcKills: counts.npcKills ?? 0,
    observedAt: counts.observedAt ?? "2026-12-09T09:00:00.000Z",
  };
}

function response(...systemActivities: SystemActivityDto[]): SystemActivityResponse {
  return { systemActivities };
}

function render(fake: Pick<ActivityApi, "systems">, enabled: boolean, strict = false) {
  // The hook reads only `systems`.
  const api: ActivityApi = {
    systemKills: vi.fn<ActivityApi["systemKills"]>(),
    subscribeKillReports: () => () => undefined,
    recentKills: vi.fn<ActivityApi["recentKills"]>(),
    ...fake,
  };
  const wrapper = ({ children }: { children: ReactNode }) => {
    const provider = createElement(ActivityApiProvider, { api, children });
    return strict ? createElement(StrictMode, null, provider) : provider;
  };
  return renderHook(({ on }) => useActivity(on), {
    wrapper,
    initialProps: { on: enabled },
  });
}

describe("useActivity", () => {
  it("stays idle and fetches nothing while disabled", () => {
    const api = { systems: vi.fn<ActivityApi["systems"]>() };

    const { result } = render(api, false);

    expect(result.current.status).toBe("idle");
    expect(result.current.bySystemId.size).toBe(0);
    expect(api.systems).not.toHaveBeenCalled();
  });

  it("loads per-system activity when enabled", async () => {
    const jita = entry(30000142, { shipJumps: 500, shipKills: 2 });
    const api = {
      systems: vi.fn(() => Promise.resolve({ kind: "ok", value: response(jita) } as const)),
    };

    const { result } = render(api, true);

    expect(result.current.status).toBe("loading");
    expect(result.current.bySystemId.size).toBe(0);
    await waitFor(() => {
      expect(result.current.status).toBe("ok");
    });
    expect(result.current).toEqual({
      status: "ok",
      observedAt: "2026-12-09T09:00:00.000Z",
      bySystemId: new Map([[30000142, jita]]),
    });
  });

  it.each([
    [
      "an unavailable answer",
      () => Promise.resolve({ kind: "error", code: "unavailable" } as const),
    ],
    ["an error answer", () => Promise.resolve({ kind: "error", code: "internal" } as const)],
    ["a rejection", () => Promise.reject(new Error("offline"))],
  ])("reports failed with an empty map after %s", async (_name, systems) => {
    const spy = vi.fn(systems);
    const { result } = render({ systems: spy }, true);

    await waitFor(() => {
      expect(result.current.status).toBe("failed");
    });
    expect(result.current.bySystemId.size).toBe(0);
  });

  it("returns idle when disabled after loading and drops late answers", async () => {
    let late: (value: { kind: "ok"; value: SystemActivityResponse }) => void = () => undefined;
    const api = {
      systems: vi.fn<ActivityApi["systems"]>(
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
    late({ kind: "ok", value: response(entry(30000142, { shipKills: 5 })) });
    await Promise.resolve();
    expect(result.current.status).toBe("idle");
    expect(result.current.bySystemId.size).toBe(0);
  });

  it("works under StrictMode, which runs the effect twice", async () => {
    const tama = entry(30002813, { shipKills: 7 });
    const api = {
      systems: vi.fn(() => Promise.resolve({ kind: "ok", value: response(tama) } as const)),
    };

    const { result } = render(api, true, true);

    await waitFor(() => {
      expect(result.current.status).toBe("ok");
    });
    expect(result.current.bySystemId.get(30002813)).toEqual(tama);
  });
});
