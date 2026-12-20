import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { LandingPage } from "./landing.page";

it("links to the cloud map and its licences without requiring a session", () => {
  render(<LandingPage autoOpen={false} saveAutoOpen={() => undefined} />, {
    wrapper: I18nProvider,
  });
  expect(
    screen
      .getAllByRole("link", { name: "Launch Intel Map" })
      .map((link) => link.getAttribute("href")),
  ).toEqual(["/map", "/map"]);
  expect(screen.getByRole("link", { name: "GitHub" }).getAttribute("href")).toBe(
    "https://github.com/4moda/yomawari",
  );
  expect(screen.getByRole("link", { name: "About and licences" }).getAttribute("href")).toBe(
    "/map#/about",
  );
});
