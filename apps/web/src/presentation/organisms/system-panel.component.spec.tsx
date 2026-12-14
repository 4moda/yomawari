import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ActivityApi } from "../../application/activity-api.port";
import { ActivityApiProvider } from "../providers/activity-api.provider";
import { I18nProvider } from "../providers/i18n.provider";
import { SystemPanel, type SelectedSystem } from "./system-panel.component";

const observedAt = "2026-12-12T12:00:00.000Z";
const jita: SelectedSystem = {
  id: 30000142,
  name: "Jita",
  securityStatus: 0.945913,
  securityBand: "high",
  regionName: "The Forge",
  constellationName: "Kimotoro",
};

function fakeApi() {
  return {
    systems: vi.fn<ActivityApi["systems"]>(() =>
      Promise.resolve({
        kind: "ok",
        value: {
          systems: [
            {
              systemId: jita.id,
              shipJumps: 1250,
              shipKills: 4,
              podKills: 2,
              npcKills: 37,
              recentKills: 0,
            },
          ],
          observedAt,
        },
      }),
    ),
    recentKills: vi.fn<ActivityApi["recentKills"]>(),
    systemKills: vi.fn<ActivityApi["systemKills"]>((systemId) =>
      Promise.resolve({
        kind: "ok",
        value: {
          systemId,
          kills: [
            {
              killmailId: 1,
              occurredAt: "2026-12-12T11:00:00.000Z",
              victimShipName: "Rifter",
              victimName: "Some Pilot",
              victimCorporationName: null,
              victimAllianceName: null,
              victimStanding: "neutral",
              attackerCount: 2,
              totalValue: 5_000_000,
            },
          ],
          missing: null,
          observedAt,
        },
      }),
    ),
  };
}

function show(system: SelectedSystem | null, api: ActivityApi = fakeApi(), complete = true) {
  render(
    <I18nProvider>
      <ActivityApiProvider api={api}>
        <SystemPanel system={system} reportsComplete={complete} />
      </ActivityApiProvider>
    </I18nProvider>,
  );
  return screen.getByRole("region", { name: "Selected system" });
}

describe("SystemPanel", () => {
  it("lists the report of the selected system, or says that none is not safe", () => {
    const system = {
      id: 30000142,
      name: "Jita",
      securityStatus: 0.9,
      securityBand: "high",
      regionName: null,
      constellationName: null,
    } as const;

    const panel = show(system);

    expect(panel.textContent).toContain("This does not mean the system is safe.");
  });

  it("asks to select a system when none is selected, and loads nothing", () => {
    const api = fakeApi();

    expect(show(null, api).textContent).toContain(
      "Click a system on the map, or find one by name, to see it here.",
    );
    expect(api.systems).not.toHaveBeenCalled();
    expect(api.systemKills).not.toHaveBeenCalled();
  });

  it("shows the system, its place, the last hour's statistics and the kills", async () => {
    const panel = show(jita);
    expect(panel.textContent).toContain("Jita 0.9");
    expect(panel.textContent).toContain("Kimotoro · The Forge");
    expect(panel.textContent).toContain("Loading kills…");

    expect(await screen.findByRole("link", { name: /^Rifter on zKillboard/ })).toBeTruthy();
    expect(screen.getAllByRole("definition").map((d) => d.textContent)).toEqual([
      "1,250",
      "4",
      "2",
      "37",
    ]);
  });

  it("says when there are no recent kills", async () => {
    const api = fakeApi();
    api.systemKills.mockResolvedValue({
      kind: "ok",
      value: { systemId: jita.id, kills: [], missing: null, observedAt },
    });
    show(jita, api);

    expect(await screen.findByText("No recent kills.")).toBeTruthy();
  });

  it.each([
    ["recent", "The newest kills may be missing: the live feed is not complete."],
    ["older", "Older kills are missing: zKillboard could not be read."],
  ] as const)("says when %s kills may be missing", async (missing, note) => {
    const api = fakeApi();
    api.systemKills.mockResolvedValue({
      kind: "ok",
      value: { systemId: jita.id, kills: [], missing, observedAt },
    });
    show(jita, api);

    expect((await screen.findByRole("status")).textContent).toBe(note);
  });

  it("says when a refresh fails, and goes on counting the ages of the older list", async () => {
    vi.useFakeTimers();
    const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    const api = fakeApi();
    const panel = show(jita, api);
    await pass(0);
    expect(panel.textContent).toContain("1 hr. ago");

    api.systemKills.mockResolvedValue({ kind: "error", code: "unavailable" });
    await pass(60 * 60_000);

    expect(screen.getByRole("alert").textContent).toBe("Could not refresh, showing older data.");
    expect(panel.textContent).toContain("2 hr. ago");
    vi.useRealTimers();
  });

  it("says when the kills and the statistics cannot be loaded", async () => {
    const api = fakeApi();
    api.systemKills.mockResolvedValue({ kind: "error", code: "unavailable" });
    api.systems.mockResolvedValue({ kind: "error", code: "unavailable" });
    show(jita, api);

    expect((await screen.findAllByRole("alert")).map((a) => a.textContent)).toEqual([
      "Could not load statistics.",
      "Could not load kills.",
    ]);
  });
});
