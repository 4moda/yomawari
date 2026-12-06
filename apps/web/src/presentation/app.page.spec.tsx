import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AppPage } from "./app.page";
import { I18nProvider } from "./i18n-provider.component";

describe("AppPage", () => {
  it("shows the app title as the main heading", () => {
    render(<AppPage />, { wrapper: I18nProvider });

    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("yomawari");
  });

  it("puts the content in the main landmark", () => {
    render(<AppPage />, { wrapper: I18nProvider });

    expect(screen.getByRole("main").contains(screen.getByRole("heading"))).toBe(true);
  });
});
