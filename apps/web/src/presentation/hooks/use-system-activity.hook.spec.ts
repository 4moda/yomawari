import { renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ActivityApi } from "../../application/activity-api.port";
import { ActivityApiProvider } from "../providers/activity-api.provider";
import { useSystemActivity } from "./use-system-activity.hook";

const observedAt = "2026-12-12T12:00:00.000Z";
const JITA = 30000142;
const TAMA = 30002813;

function fakeApi() {
  return {
    systems: vi.fn<ActivityApi["systems"]>(() =>
      Promise.resolve({
        kind: "ok",
        value: {
          systems: [
            {
              systemId: JITA,
              shipJumps: 250,
              shipKills: 2,
              podKills: 1,
              npcKills: 3,
              recentKills: 0,
            },
          ],
          observedAt,
        },
      }),
    ),
    systemKills: vi.fn<ActivityApi["systemKills"]>((systemId) =>
      Promise.resolve({ kind: "ok", value: { systemId, kills: [], observedAt } }),
    ),
  };
}

function render(api: ActivityApi) {
  return renderHook(({ systemId }) => useSystemActivity(systemId), {
    initialProps: { systemId: JITA },
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(ActivityApiProvider, { api, children }),
  });
}

describe("useSystemActivity", () => {
  it("loads the system's statistics and kills", async () => {
    const api = fakeApi();
    const { result } = render(api);
    expect(result.current.kills.status).toBe("loading");

    await waitFor(() => {
      expect(result.current.kills).toEqual({
        status: "ok",
        value: { systemId: JITA, kills: [], observedAt },
      });
    });
    expect(result.current.stats).toMatchObject({ status: "ok", value: { shipJumps: 250 } });
    expect(api.systemKills).toHaveBeenCalledWith(JITA);
  });

  it("loads again for another system, with zeros when nothing happened there", async () => {
    const { result, rerender } = render(fakeApi());
    await waitFor(() => {
      expect(result.current.stats.status).toBe("ok");
    });

    rerender({ systemId: TAMA });
    expect(result.current.stats.status).toBe("loading");
    expect(result.current.kills.status).toBe("loading");

    await waitFor(() => {
      expect(result.current.stats).toEqual({
        status: "ok",
        value: { shipJumps: 0, shipKills: 0, podKills: 0, npcKills: 0 },
      });
    });
  });

  it("drops an answer for a system that is no longer selected", async () => {
    const api = fakeApi();
    let answerJita: () => void = () => undefined;
    api.systemKills.mockImplementationOnce(
      (systemId) =>
        new Promise((resolve) => {
          answerJita = () => {
            resolve({ kind: "ok", value: { systemId, kills: [], observedAt } });
          };
        }),
    );
    const { result, rerender } = render(api);
    rerender({ systemId: TAMA });
    await waitFor(() => {
      expect(result.current.kills).toMatchObject({ status: "ok", value: { systemId: TAMA } });
    });

    answerJita();
    await Promise.resolve();

    expect(result.current.kills).toMatchObject({ status: "ok", value: { systemId: TAMA } });
  });

  it("fails each part on its own", async () => {
    const api = fakeApi();
    api.systemKills.mockResolvedValue({ kind: "error", code: "unavailable" });
    api.systems.mockRejectedValue(new Error("down"));
    const { result } = render(api);

    await waitFor(() => {
      expect(result.current.kills.status).toBe("failed");
      expect(result.current.stats.status).toBe("failed");
    });
  });
});
