import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { SystemPanel } from "./system-panel.component";

describe("SystemPanel", () => {
  it("asks to select a system when none is selected", () => {
    render(<SystemPanel system={null} />, { wrapper: I18nProvider });

    expect(screen.getByRole("region", { name: "Selected system" }).textContent).toContain(
      "Click a system on the map, or find one by name, to see it here.",
    );
  });

  it("shows the selected system's name and rounded security status", () => {
    render(
      <SystemPanel system={{ name: "Jita", securityStatus: 0.945913, securityBand: "high" }} />,
      { wrapper: I18nProvider },
    );

    expect(screen.getByText("Jita")).toBeTruthy();
    expect(screen.getByRole("definition").textContent).toBe("0.9");
  });
});
