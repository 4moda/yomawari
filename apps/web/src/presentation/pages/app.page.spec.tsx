import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { AppPage } from "./app.page";

describe("AppPage", () => {
  it("shows the app title as the heading in the banner", () => {
    render(<AppPage />, { wrapper: I18nProvider });

    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("yomawari");
    expect(screen.getByRole("banner").contains(heading)).toBe(true);
  });

  it("says what the app is for in the main landmark", () => {
    render(<AppPage />, { wrapper: I18nProvider });

    expect(screen.getByRole("main").textContent).toBe(
      "Situational awareness for EVE Online pilots.",
    );
  });
});
