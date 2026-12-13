import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { LocalGangMatchDto } from "@yomawari/shared/local";
import { I18nProvider } from "../providers/i18n.provider";
import { LocalGangAlerts } from "./local-gang-alerts.component";

const match: LocalGangMatchDto = {
  gangId: "gang-1",
  memberCount: 7,
  matchedNames: ["Pilot Alpha", "Pilot Delta"],
  lastSystemId: 30002813,
  lastSystemName: "Tama",
  lastSeenAt: "2026-12-09T09:30:00.000Z",
  lastSource: "killmail",
  capabilities: ["interdictor", "cyno"],
  confidence: 0.85,
};

describe("LocalGangAlerts", () => {
  it("renders nothing when no gangs are matched", () => {
    const { container } = render(<LocalGangAlerts gangs={[]} />, { wrapper: I18nProvider });

    expect(container.firstChild).toBeNull();
  });

  it("renders a danger card with matched counts, pilots, last seen system, confidence, and capabilities", () => {
    render(<LocalGangAlerts gangs={[match]} />, { wrapper: I18nProvider });

    expect(screen.getByRole("region", { name: "Active gangs detected in local" })).toBeTruthy();
    expect(screen.getByText("2 of 7 members in local")).toBeTruthy();
    expect(screen.getByText("Last seen: Tama")).toBeTruthy();
    expect(screen.getByText("85% confidence")).toBeTruthy();
    expect(screen.getByText("Matched: Pilot Alpha, Pilot Delta")).toBeTruthy();
    expect(screen.getByText("Interdictor")).toBeTruthy();
    expect(screen.getByText("Cyno")).toBeTruthy();
  });

  it("says when the last sighting is from intel, not from a kill", () => {
    render(<LocalGangAlerts gangs={[{ ...match, lastSource: "intel" }]} />, {
      wrapper: I18nProvider,
    });

    expect(screen.getByText("Last seen: Tama (intel)")).toBeTruthy();
  });

  it("falls back to Unknown system when lastSystemName is null", () => {
    render(<LocalGangAlerts gangs={[{ ...match, lastSystemName: null, capabilities: [] }]} />, {
      wrapper: I18nProvider,
    });

    expect(screen.getByText("Last seen: Unknown system")).toBeTruthy();
  });
});
