import type { SystemKillsResponse } from "@yomawari/shared/activity";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ActivityApi } from "../../application/activity-api.port";
import type { DiplomacyApi } from "../../application/diplomacy-api.port";
import { ActivityApiProvider } from "../providers/activity-api.provider";
import { DiplomacyApiProvider } from "../providers/diplomacy-api.provider";
import { I18nProvider } from "../providers/i18n.provider";
import { SystemDock, type SelectedSystem } from "./system-dock.component";

const NOW = "2026-12-12T12:00:00.000Z";
const jita: SelectedSystem = {
  id: 30000142,
  name: "Jita",
  securityStatus: 0.945913,
  securityBand: "high",
  regionName: "The Forge",
};

function fakeApi() {
  return {
    systems: vi.fn<ActivityApi["systems"]>(() =>
      Promise.resolve({
        kind: "ok",
        value: {
          formatVersion: 1,
          systemActivities: [
            {
              systemId: jita.id,
              shipJumps: 1250,
              shipKills: 4,
              podKills: 2,
              npcKills: 37,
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
        value: {
          systemId,
          kills: [
            {
              killmailId: 1,
              occurredAt: "2026-12-12T11:00:00.000Z",
              systemId,
              victim: {
                characterId: 91000001,
                name: "Some Pilot",
                corporationId: 98000001,
                corporationName: null,
                allianceId: 99000001,
                allianceName: null,
                ticker: null,
                shipTypeId: 587,
                shipGroupId: 25,
                shipName: "Rifter",
                standing: "neutral",
              },
              attackers: { playerCount: 0, friendlyCount: 0, ships: [], pilots: [] },
              totalValue: 5_000_000,
              pod: null,
            },
          ],
          missing: null,
          personalized: true,
        },
      }),
    ),
  };
}

const diplomacy: DiplomacyApi = {
  sovereignty: () => Promise.resolve({ kind: "error", code: "unavailable" }),
  holder: () =>
    Promise.resolve({
      kind: "ok",
      value: { holder: { allianceId: 99000001, name: "Some Alliance", ticker: "SOME" } },
    }),
};

function show(api: ActivityApi = fakeApi(), props: Partial<Parameters<typeof SystemDock>[0]> = {}) {
  render(
    <I18nProvider>
      <ActivityApiProvider api={api}>
        <DiplomacyApiProvider api={diplomacy}>
          <SystemDock
            system={jita}
            jumps={null}
            sovereignty={null}
            loggedIn
            onClose={() => {}}
            {...props}
          />
        </DiplomacyApiProvider>
      </ActivityApiProvider>
    </I18nProvider>,
  );
  return screen.getByRole("region", { name: "Selected system" });
}

describe("SystemDock", () => {
  it("names whom the jumps are counted from, when there are several", () => {
    expect(show(fakeApi(), { jumps: 1, jumpsFrom: "Scout" }).textContent).toContain(
      "1 jump from Scout",
    );
  });

  it("sums the system and its last hour up, and lists the kills", async () => {
    const dock = show(fakeApi(), { jumps: 3, sovereignty: "hostile" });
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Jita 0.9");
    expect(dock.textContent).toContain("The Forge");
    expect(dock.textContent).toContain("3 jumps from you");
    expect(dock.textContent).toContain("Sovereignty: hostile");
    expect(dock.textContent).toContain("Loading kills…");

    expect(await screen.findByRole("link", { name: /^Killmails of Rifter/ })).toBeTruthy();
    expect(screen.getAllByRole("definition").map((d) => d.textContent)).toEqual([
      "1,250",
      "4",
      "2",
      "37",
    ]);
  });

  it("names the alliance that holds the system, beside the standing", async () => {
    const dock = show(fakeApi(), { sovereignty: "friendly" });

    const holder = await screen.findByRole("link", { name: /Some Alliance/ });
    expect(holder.getAttribute("href")).toBe("https://zkillboard.com/alliance/99000001/");
    expect(dock.textContent).toContain("Sovereignty: friendly · Some Alliance [SOME]");
  });

  it("leaves out what is not known", () => {
    const dock = show(fakeApi(), { system: { ...jita, regionName: null } });

    expect(dock.textContent).not.toContain("The Forge");
    expect(dock.textContent).not.toContain("from you");
    expect(dock.textContent).not.toContain("Sovereignty");
  });

  it.each([
    [true, false, "Could not read your contacts: friends may show as enemies."],
    [true, true, "Loading your contacts: friends may show as enemies until then."],
    [false, false, "Logged out: friends are not told apart."],
  ])("says why friends are not told apart (%s, %s)", async (loggedIn, contactsLoading, note) => {
    const api = fakeApi();
    const value = (await api.systemKills(jita.id)) as { value: SystemKillsResponse };
    api.systemKills.mockResolvedValue({
      kind: "ok",
      value: { ...value.value, personalized: false },
    });
    show(api, { loggedIn, contactsLoading });

    expect(await screen.findByText(note)).toBeTruthy();
  });

  it("links to the system's killmails and Dotlan in a new tab", () => {
    show(fakeApi(), { system: { ...jita, name: "New Caldari" } });

    const links = ["Killmails", "Dotlan"].map((site) =>
      screen.getByRole("link", { name: `New Caldari on ${site} (opens in a new tab)` }),
    );
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "https://zkillboard.com/system/30000142/",
      "https://evemaps.dotlan.net/system/New_Caldari",
    ]);
    for (const link of links) {
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    }
  });

  it("closes with its button", () => {
    const onClose = vi.fn();
    show(fakeApi(), { onClose });

    fireEvent.click(screen.getByRole("button", { name: "Close the system dock" }));

    expect(onClose).toHaveBeenCalled();
  });

  it("says when there are no recent kills", async () => {
    const api = fakeApi();
    api.systemKills.mockResolvedValue({
      kind: "ok",
      value: { systemId: jita.id, kills: [], missing: null, personalized: true },
    });
    show(api);

    expect(await screen.findByText("No recent kills.")).toBeTruthy();
  });

  it("says when the newest kills may be missing", async () => {
    const api = fakeApi();
    api.systemKills.mockResolvedValue({
      kind: "ok",
      value: { systemId: jita.id, kills: [], missing: "recent", personalized: true },
    });
    show(api);

    expect((await screen.findByRole("status")).textContent).toBe(
      "The newest kills may be missing: the live feed is not complete.",
    );
  });

  it("says when a refresh fails, and goes on counting the ages of the older list", async () => {
    vi.useFakeTimers({ now: Date.parse(NOW) });
    const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    const api = fakeApi();
    show(api);
    await pass(0);
    expect(screen.getByText("1h")).toBeTruthy();

    api.systemKills.mockResolvedValue({ kind: "error", code: "unavailable" });
    await pass(60 * 60_000);

    expect(screen.getByRole("alert").textContent).toBe("Could not refresh, showing older data.");
    expect(screen.getByText("2h")).toBeTruthy();
    vi.useRealTimers();
  });

  it("says when the kills and the statistics cannot be loaded", async () => {
    const api = fakeApi();
    api.systemKills.mockResolvedValue({ kind: "error", code: "unavailable" });
    api.systems.mockResolvedValue({ kind: "error", code: "unavailable" });
    show(api);

    expect((await screen.findAllByRole("alert")).map((a) => a.textContent)).toEqual([
      "Could not load statistics.",
      "Could not load kills.",
    ]);
  });
});
