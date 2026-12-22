import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useActiveTab } from "../hooks/use-active-tab.hook";
import { I18nProvider } from "../providers/i18n.provider";
import { ActiveTabPage } from "./active-tab.page";

vi.mock("../hooks/use-active-tab.hook");

const show = () =>
  render(
    <I18nProvider>
      <ActiveTabPage>
        <p>The app</p>
      </ActiveTabPage>
    </I18nProvider>,
  );

describe("ActiveTabPage", () => {
  beforeEach(() => vi.mocked(useActiveTab).mockReset());

  it("shows the app in the active tab", () => {
    vi.mocked(useActiveTab).mockReturnValue(true);
    show();
    expect(screen.queryByText("The app")).not.toBeNull();
  });

  it("replaces the app in an older tab with a message", () => {
    vi.mocked(useActiveTab).mockReturnValue(false);
    show();
    expect(screen.queryByText("The app")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Reload this page to use it here");
  });
});
