import { act, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { UniverseFile } from "@yomawari/shared/universe";
import type { UniverseSource } from "../../application/universe-source.port";
import { I18nProvider } from "../providers/i18n.provider";
import { UniverseSourceProvider } from "../providers/universe-source.provider";
import { AboutPage } from "./about.page";

const universe: UniverseSource = {
  load: () => Promise.resolve({ sde: { buildNumber: 3772124 } } as unknown as UniverseFile),
};

function show(source: UniverseSource = universe) {
  render(<AboutPage />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <I18nProvider>
        <UniverseSourceProvider source={source}>{children}</UniverseSourceProvider>
      </I18nProvider>
    ),
  });
}

describe("AboutPage", () => {
  it("has its title as the heading in the banner, with a link back to the map", () => {
    show();

    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("About and licences");
    expect(screen.getByRole("banner").contains(heading)).toBe(true);
    expect(screen.getByRole("link", { name: "Back to the map" }).getAttribute("href")).toBe("#/");
  });

  it("shows the CCP notice with a link to the EVE Developer License", () => {
    show();

    const main = screen.getByRole("main");
    expect(main.textContent).toContain("© 2014 CCP hf. All rights reserved.");
    expect(main.textContent).toContain("This project is not affiliated with CCP.");
    expect(screen.getByRole("link", { name: "EVE Developer License" }).getAttribute("href")).toBe(
      "https://developers.eveonline.com/license-agreement",
    );
  });

  it("shows the terms of use", () => {
    show();

    expect(screen.getByRole("heading", { level: 2, name: "Terms of use" })).toBeTruthy();
  });

  it("credits the source of the killmails", () => {
    show();

    expect(screen.getByRole("link", { name: "zKillboard" }).getAttribute("href")).toBe(
      "https://zkillboard.com/",
    );
  });

  it("shows the SDE build of the map data", async () => {
    show();

    expect(await screen.findByText("Map data: SDE build 3772124")).toBeDefined();
  });

  it("leaves the map data line out when the universe file does not load", async () => {
    const source = { load: vi.fn(() => Promise.reject(new Error("offline"))) };
    show(source);

    await waitFor(() => {
      expect(source.load).toHaveBeenCalled();
    });
    await act(async () => {}); // let the rejection settle and the page render again
    expect(screen.getByRole("main").textContent).not.toContain("Map data");
  });

  it("links to the third-party licences that the build writes", () => {
    show();

    expect(screen.getByRole("link", { name: "third-party licences" }).getAttribute("href")).toBe(
      "/licenses.txt",
    );
  });
});
