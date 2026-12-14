import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { PodMarker } from "./pod-marker.component";

describe("PodMarker", () => {
  it("says what the pod was worth, and when in EVE time, and links its killmail", () => {
    render(
      <PodMarker
        pod={{ killmailId: 8, occurredAt: "2026-12-12T21:05:30.000Z", totalValue: 12_500_000 }}
      />,
      { wrapper: I18nProvider },
    );

    const link = screen.getByRole("link", { name: /Pod lost too at 21:05 EVE, 12.5M ISK/ });
    expect(link.textContent).toBe("+ pod 12.5M");
    expect(link.getAttribute("href")).toBe("https://zkillboard.com/kill/8/");
  });
});
