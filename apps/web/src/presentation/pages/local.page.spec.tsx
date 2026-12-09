import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { LocalAnalyzeResponse, LocalPilotDto } from "@yomawari/shared/local";
import type { LocalApi } from "../../application/local-api.port";
import { I18nProvider } from "../providers/i18n.provider";
import { LocalApiProvider } from "../providers/local-api.provider";
import { LocalPage } from "./local.page";

const pilotBravo: LocalPilotDto = {
  name: "Pilot Bravo",
  characterId: 91000011,
  corporationId: 1000167,
  allianceId: null,
  securityStatus: 0.5,
  birthday: "2026-11-01T00:00:00.000Z",
  isNpcCorp: true,
  kills: 1,
  losses: 6,
  recentKillCount72h: 0,
  relation: "friendly",
  classification: "prey",
  reasons: ["moreLossesThanKills", "youngCharacter", "npcCorpLowKills"],
};

const leaveResponse: LocalAnalyzeResponse = {
  verdict: "leave",
  reasons: ["hostilePresent", "hunterPresent"],
  pilots: [
    {
      name: "Pilot Alpha",
      characterId: 91000010,
      corporationId: 98000010,
      allianceId: 99000010,
      securityStatus: -4.2,
      birthday: "2018-04-12T00:00:00.000Z",
      isNpcCorp: false,
      kills: 210,
      losses: 15,
      recentKillCount72h: 4,
      relation: "hostile",
      classification: "hunter",
      reasons: ["hostileStanding", "lowSecurityStatus", "highKillRatio", "recentKills"],
    },
    pilotBravo,
  ],
  gangs: [],
  personalized: true,
  analyzedAt: "2026-12-09T09:15:00.000Z",
};

function show(api: LocalApi) {
  render(<LocalPage />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <I18nProvider>
        <LocalApiProvider api={api}>{children}</LocalApiProvider>
      </I18nProvider>
    ),
  });
}

describe("LocalPage", () => {
  it("renders the heading, back link, and disabled Analyze/Clear buttons initially", () => {
    const api = { analyze: vi.fn<LocalApi["analyze"]>() };
    show(api);

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Local");
    expect(screen.getByRole("link", { name: "Back to the map" }).getAttribute("href")).toBe("#/");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Analyze" }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Clear" }).disabled).toBe(true);
  });

  it("analyzes pasted pilot names, renders verdict, summary, and pilot table, and clears cleanly", async () => {
    const api = {
      analyze: vi.fn<LocalApi["analyze"]>(() =>
        Promise.resolve({ kind: "ok", value: leaveResponse }),
      ),
    };
    show(api);

    const textarea = screen.getByLabelText("Local pilot list");
    fireEvent.change(textarea, { target: { value: "Pilot Alpha\nPilot Bravo" } });
    fireEvent.click(screen.getByRole("button", { name: "Analyze" }));

    expect(api.analyze).toHaveBeenCalledWith("Pilot Alpha\nPilot Bravo");
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("Leave");
    expect(status.textContent).toContain("2 pilots · 1 hunters · 1 prey · 0 unknown · 1 hostile");
    expect(status.textContent).toContain("Hostile pilot in local · Likely hunter in local");
    expect(screen.getByRole("rowheader", { name: "Pilot Alpha" })).toBeTruthy();
    expect(screen.getByRole("rowheader", { name: "Pilot Bravo" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByLabelText<HTMLTextAreaElement>("Local pilot list").value).toBe("");
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("shows a note when the response is unpersonalized (logged out)", async () => {
    const api = {
      analyze: vi.fn<LocalApi["analyze"]>(() =>
        Promise.resolve({
          kind: "ok",
          value: {
            verdict: "caution",
            reasons: ["unknownPilotPresent"],
            pilots: [
              {
                ...pilotBravo,
                name: "Pilot Charlie",
                relation: "neutral",
                classification: "unknown",
                reasons: [],
              },
            ],
            gangs: [],
            personalized: false,
            analyzedAt: "2026-12-09T09:15:00.000Z",
          },
        }),
      ),
    };
    show(api);

    fireEvent.change(screen.getByLabelText("Local pilot list"), {
      target: { value: "Pilot Charlie" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Analyze" }));

    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("Caution");
    expect(status.textContent).toContain("Log in with EVE Online to include personal standings.");
  });

  it.each([
    ["badRequest", "Invalid input or more than 500 unique pilots."],
    ["internal", "Could not analyze local. Try again."],
  ] as const)("shows an alert when analysis fails with %s", async (code, message) => {
    const api = {
      analyze: vi.fn<LocalApi["analyze"]>(() => Promise.resolve({ kind: "error", code })),
    };
    show(api);

    fireEvent.change(screen.getByLabelText("Local pilot list"), {
      target: { value: "Pilot Alpha" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Analyze" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe(message);
    });
  });

  it("renders active gang alert cards above the pilot table when gangs are matched", async () => {
    const api = {
      analyze: vi.fn<LocalApi["analyze"]>(() =>
        Promise.resolve({
          kind: "ok",
          value: {
            ...leaveResponse,
            reasons: ["hostilePresent", "hunterPresent", "gangMemberPresent"],
            gangs: [
              {
                gangId: "gang-1",
                memberCount: 7,
                matchedNames: ["Pilot Alpha"],
                lastSystemId: 30002813,
                lastSystemName: "Tama",
                lastSeenAt: "2026-12-09T09:30:00.000Z",
                capabilities: ["interdictor", "cyno"],
                confidence: 0.85,
              },
            ],
          },
        }),
      ),
    };
    show(api);

    fireEvent.change(screen.getByLabelText("Local pilot list"), {
      target: { value: "Pilot Alpha" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Analyze" }));

    expect(
      await screen.findByRole("region", { name: "Active gangs detected in local" }),
    ).toBeTruthy();
    expect(screen.getByText("1 of 7 members in local")).toBeTruthy();
    expect(screen.getByText("Interdictor")).toBeTruthy();
  });
});
