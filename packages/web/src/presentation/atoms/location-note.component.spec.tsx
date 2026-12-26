import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { LocationNote } from "./location-note.component";

describe("LocationNote", () => {
  it.each([
    ["Thera", "You are in Thera, which is not on the universe map."],
    [null, "You are in a system that is not on the universe map."],
  ])("says the character is off the map (system: %s)", (system, text) => {
    render(<LocationNote note={{ kind: "offMap", system }} />, { wrapper: I18nProvider });

    expect(screen.getByRole("status").textContent).toBe(text);
  });

  it.each([
    ["Thera", "Scout is in Thera, which is not on the universe map."],
    [null, "Scout is in a system that is not on the universe map."],
  ])("names the character when there are several (system: %s)", (system, text) => {
    render(<LocationNote note={{ kind: "offMap", name: "Scout", system }} />, {
      wrapper: I18nProvider,
    });

    expect(screen.getByRole("status").textContent).toBe(text);
  });
});

describe("LocationNote and contacts", () => {
  it("says that friends may show as enemies", () => {
    render(<LocationNote note={{ kind: "contactsMissing" }} />, { wrapper: I18nProvider });

    expect(screen.getByRole("status").textContent).toContain("friends may show as enemies");
  });
});
