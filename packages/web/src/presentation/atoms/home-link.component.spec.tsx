import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { HomeLink } from "./home-link.component";

it("links back to the introduction even when auto-open is on", () => {
  render(<HomeLink>Intel Deck</HomeLink>, { wrapper: I18nProvider });
  expect(screen.getByRole("link", { name: "Intel Deck home" }).getAttribute("href")).toBe("/#home");
});
