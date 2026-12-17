import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { LocationNote } from "./location-note.component";

describe("LocationNote", () => {
  it("says to log in again when the location was not granted", () => {
    render(<LocationNote note={{ kind: "scopeMissing" }} />, { wrapper: I18nProvider });

    expect(screen.getByRole("status").textContent).toBe(
      "To see your location here, allow it by logging in again. Log in again",
    );
    expect(screen.getByRole("link", { name: "Log in again" }).getAttribute("href")).toBe(
      "/api/auth/login",
    );
  });

  it.each([
    ["Thera", "You are in Thera, which is not on the universe map."],
    [null, "You are in a system that is not on the universe map."],
  ])("says the character is off the map (system: %s)", (system, text) => {
    render(<LocationNote note={{ kind: "offMap", system }} />, { wrapper: I18nProvider });

    expect(screen.getByRole("status").textContent).toBe(text);
  });
});

describe("LocationNote and contacts", () => {
  it("says that friends may show as enemies", () => {
    render(<LocationNote note={{ kind: "contactsMissing" }} />, { wrapper: I18nProvider });

    expect(screen.getByRole("status").textContent).toContain("friends may show as enemies");
  });
});
