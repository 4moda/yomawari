import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { LandingPage } from "./landing.page";

it("links to the cloud map and its licences without requiring a session", () => {
  render(<LandingPage />, { wrapper: I18nProvider });
  expect(screen.getByRole("link", { name: "Launch Intel Map" }).getAttribute("href")).toBe("/map");
  expect(screen.getByRole("link", { name: "About and licences" }).getAttribute("href")).toBe(
    "/map#/about",
  );
});
