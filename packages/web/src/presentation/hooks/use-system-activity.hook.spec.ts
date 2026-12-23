import { act, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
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
          formatVersion: 1,
          systemActivities: [
            {
              systemId: JITA,
              shipJumps: 250,
              shipKills: 2,
              podKills: 1,
              npcKills: 3,
            },
          ],
        },
      }),
    ),
    subscribeKillReports: () => () => undefined,
    recentKills: vi.fn<ActivityApi["recentKills"]>(),
    systemKills: vi.fn<ActivityApi["systemKills"]>((systemId) =>
      Promise.resolve({
        kind: "ok",
        value: { systemId, kills: [], missing: null, personalized: true, observedAt },
      }),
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

const MINUTE_MS = 60_000;
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("useSystemActivity", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("loads the kills again every minute, keeping the old list meanwhile", async () => {
    vi.useFakeTimers();
    const api = fakeApi();
    const { result } = render(api);
    await pass(0);
    const first = result.current.kills;
    expect(first.status).toBe("ok");

    await pass(MINUTE_MS - 10_000);
    expect(api.systemKills).toHaveBeenCalledTimes(1);

    api.systemKills.mockImplementationOnce(() => new Promise(() => undefined));
    await pass(10_000);
    expect(api.systemKills).toHaveBeenCalledTimes(2);
    expect(result.current.kills).toBe(first);

    // A reload that fails keeps the list too, marked stale, and the next one replaces it.
    api.systemKills.mockResolvedValueOnce({ kind: "error", code: "unavailable" });
    await pass(MINUTE_MS);
    expect(result.current.kills).toEqual({ ...first, stale: true });
    await pass(MINUTE_MS);
    expect(result.current.kills).toEqual(first);
    expect(result.current.kills).not.toBe(first);
    expect(api.systems).toHaveBeenCalledTimes(1);
  });

  it("does not reload while the tab is hidden, and catches up when it shows again", async () => {
    vi.useFakeTimers();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    const api = fakeApi();
    render(api);

    await pass(20 * MINUTE_MS);
    expect(api.systemKills).toHaveBeenCalledTimes(1);

    hidden.mockReturnValue(false);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(api.systemKills).toHaveBeenCalledTimes(2);
  });

  it("loads the system's statistics and kills", async () => {
    const api = fakeApi();
    const { result } = render(api);
    expect(result.current.kills.status).toBe("loading");

    await waitFor(() => {
      expect(result.current.kills).toEqual({
        status: "ok",
        value: { systemId: JITA, kills: [], missing: null, personalized: true, observedAt },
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
            resolve({
              kind: "ok",
              value: { systemId, kills: [], missing: null, personalized: true, observedAt },
            });
          };
        }),
    );
    const { result, rerender } = render(api);
    rerender({ systemId: TAMA });
    await waitFor(() => {
      expect(result.current.kills).toMatchObject({ status: "ok", value: { systemId: TAMA } });
    });

    await act(async () => {
      answerJita();
      await new Promise((resolve) => setTimeout(resolve));
    });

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

it("uses the shared stream during healthy idle and resumes HTTP only when it becomes unavailable", async () => {
  vi.useFakeTimers();
  const api = fakeApi();
  const live = vi.fn<ActivityApi["systemKills"]>(api.systemKills.getMockImplementation());
  const initialProps: { reader: ActivityApi["systemKills"] | undefined } = { reader: live };
  const { rerender, unmount } = renderHook(
    ({ reader }: { reader: ActivityApi["systemKills"] | undefined }) =>
      useSystemActivity(JITA, reader),
    {
      initialProps,
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(ActivityApiProvider, { api, children }),
    },
  );
  try {
    await pass(0);
    await pass(4 * MINUTE_MS);
    expect(live).toHaveBeenCalledTimes(1);
    expect(api.systemKills).not.toHaveBeenCalled();
    const updated = vi.fn<ActivityApi["systemKills"]>(api.systemKills.getMockImplementation());
    rerender({ reader: updated });
    await pass(0);
    expect(updated).toHaveBeenCalledTimes(1);
    expect(api.systemKills).not.toHaveBeenCalled();
    rerender({ reader: undefined });
    await pass(0);
    expect(api.systemKills).toHaveBeenCalledTimes(1);
    await pass(MINUTE_MS);
    expect(api.systemKills).toHaveBeenCalledTimes(2);
    rerender({ reader: updated });
    await pass(0);
    await pass(2 * MINUTE_MS);
    expect(api.systemKills).toHaveBeenCalledTimes(2);
  } finally {
    unmount();
    vi.useRealTimers();
  }
});

it("ignores obsolete transport failures instead of starting healthy live retries", async () => {
  vi.useFakeTimers();
  const api = fakeApi();
  let finish!: (value: Awaited<ReturnType<ActivityApi["systemKills"]>>) => void;
  api.systemKills.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const live = vi.fn<ActivityApi["systemKills"]>().mockResolvedValue({
    kind: "ok",
    value: {
      systemId: JITA,
      kills: [],
      missing: null,
      personalized: true,
      observedAt,
    },
  });
  const initialProps: { reader: ActivityApi["systemKills"] | undefined } = { reader: undefined };
  const { rerender, unmount } = renderHook(({ reader }) => useSystemActivity(JITA, reader), {
    initialProps,
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(ActivityApiProvider, { api, children }),
  });
  try {
    await pass(0);
    rerender({ reader: live });
    await pass(0);
    await act(async () => {
      finish({ kind: "error", code: "unavailable" });
      await Promise.resolve();
    });
    await pass(2 * MINUTE_MS);
    expect(live).toHaveBeenCalledTimes(1);
    expect(api.systemKills).toHaveBeenCalledTimes(1);
  } finally {
    unmount();
    vi.useRealTimers();
  }
});

it("keeps retrying a failed selection when an obsolete selection succeeds", async () => {
  vi.useFakeTimers();
  const api = fakeApi();
  let finish!: (value: Awaited<ReturnType<ActivityApi["systemKills"]>>) => void;
  const live = vi
    .fn<ActivityApi["systemKills"]>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValue({ kind: "error", code: "unavailable" });
  const { rerender, unmount } = renderHook(({ id }) => useSystemActivity(id, live), {
    initialProps: { id: JITA },
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(ActivityApiProvider, { api, children }),
  });
  try {
    await pass(0);
    rerender({ id: TAMA });
    await pass(0);
    await act(async () => {
      finish({
        kind: "ok",
        value: { systemId: JITA, kills: [], missing: null, personalized: true, observedAt },
      });
      await Promise.resolve();
    });
    await pass(MINUTE_MS);
    expect(live).toHaveBeenCalledTimes(3);
    expect(live).toHaveBeenLastCalledWith(TAMA, true);
    expect(api.systemKills).not.toHaveBeenCalled();
  } finally {
    unmount();
    vi.useRealTimers();
  }
});
