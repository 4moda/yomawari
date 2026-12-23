import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { FirstTimeGuide } from "./first-time-guide.component";

const logs = vi.hoisted((): { value: unknown } => ({ value: null }));
vi.mock("../providers/intel-logs.provider", () => ({ useIntelLogs: () => logs.value }));

const nothing = { supported: true, folder: null, folderReady: true };
const chosen = { ...nothing, folder: { name: "Chatlogs" } };

function show(value: object, channels: readonly string[] = []) {
  logs.value = value;
  return render(<FirstTimeGuide channels={channels} />, { wrapper: I18nProvider }).container;
}

describe("FirstTimeGuide", () => {
  afterEach(() => {
    localStorage.clear();
  });

  it("names both steps and leads to the settings", () => {
    show(nothing);

    expect(screen.getAllByRole("listitem").map(({ textContent }) => textContent)).toEqual([
      "1Choose your Chatlogs folder",
      "2Add your intel channels",
    ]);
    expect(screen.getByRole("link", { name: "Open settings" }).getAttribute("href")).toBe(
      "#/settings",
    );
  });

  it("ticks the step that is done", () => {
    show(chosen);

    expect(screen.getAllByRole("img", { name: "Done" })).toHaveLength(1);
    expect(screen.getAllByRole("listitem")[0]?.dataset["done"]).toBe("true");
  });

  it("is gone when both are done, and waits for the remembered folder", () => {
    expect(show(chosen, ["North Intel"]).textContent).toBe("");
    expect(show({ ...nothing, folderReady: false }).textContent).toBe("");
  });

  it("only says where it works in a browser that cannot open folders", () => {
    show({ ...nothing, supported: false });

    expect(screen.getByText(/needs Chrome or Edge/)).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("stays closed once closed", () => {
    show(nothing);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status")).toBeNull();

    cleanup();
    expect(show(nothing).textContent).toBe("");
  });
});
