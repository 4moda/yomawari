import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { MenuCharacter, SystemMenuActions } from "../hooks/use-game-client.hook";
import { I18nProvider } from "../providers/i18n.provider";
import { SystemMenu } from "./system-menu.component";

const system = {
  id: 30000142,
  name: "New Caldari",
  securityStatus: 0.9,
  securityBand: "high" as const,
  regionName: "The Forge",
};
const pilot: MenuCharacter = { id: 90000001, name: "Test Pilot", online: true };

function open(characters: readonly MenuCharacter[]) {
  const actions = {
    characters,
    refresh: vi.fn<SystemMenuActions["refresh"]>(),
    send: vi.fn<SystemMenuActions["send"]>(),
    copyName: vi.fn<SystemMenuActions["copyName"]>(),
  };
  render(
    <SystemMenu system={system} actions={actions}>
      <p>trigger</p>
    </SystemMenu>,
    { wrapper: I18nProvider },
  );
  fireEvent.contextMenu(screen.getByText("trigger"));
  return actions;
}

const item = (name: RegExp) => screen.getByRole("menuitem", { name });

/** As the keyboard does: the arrow on the parent item opens its submenu. */
function openSubmenu(name: RegExp) {
  fireEvent.keyDown(item(name), { key: "ArrowRight" });
}

describe("SystemMenu", () => {
  it("does not send by the auto-repeat of a held Enter or Space", () => {
    const actions = open([pilot]);
    openSubmenu(/Set destination/);

    for (const key of ["Enter", " "]) {
      fireEvent.keyDown(item(/Test Pilot/), { key, repeat: true });
      fireEvent.keyDown(item(/Show info/), { key, repeat: true });
    }
    expect(actions.send).not.toHaveBeenCalled();

    fireEvent.keyDown(item(/Test Pilot/), { key: "Enter" });
    expect(actions.send).toHaveBeenCalledExactlyOnceWith("destination", pilot, system);
  });

  it("opens on a right-click with the system, the commands and the links", () => {
    const actions = open([pilot]);

    expect(screen.getByRole("menu").textContent).toContain("New Caldari 0.9 The Forge");
    expect(actions.refresh).toHaveBeenCalledTimes(1);
    expect(item(/zKillboard/).getAttribute("href")).toBe("https://zkillboard.com/system/30000142/");
    expect(item(/Dotlan/).getAttribute("href")).toBe(
      "https://evemaps.dotlan.net/system/New_Caldari",
    );
  });

  it("takes the end of the long press that opened it, so that nothing under the finger is clicked", () => {
    open([pilot]);

    // False: the default, the browser's click, was prevented.
    expect(fireEvent.touchEnd(screen.getByText("trigger"))).toBe(false);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(fireEvent.touchEnd(screen.getByText("trigger"))).toBe(true);
  });

  it("sends a destination only by the character in the submenu, also when there is one", () => {
    const actions = open([pilot]);

    fireEvent.click(item(/Set destination/));
    expect(actions.send).not.toHaveBeenCalled();
    openSubmenu(/Set destination/);
    fireEvent.click(item(/Test Pilot/));

    expect(actions.send).toHaveBeenCalledExactlyOnceWith("destination", pilot, system);
  });

  it("adds a waypoint, shows information and copies the name", () => {
    const actions = open([pilot]);
    openSubmenu(/Add waypoint/);
    fireEvent.click(item(/Test Pilot/));
    expect(actions.send).toHaveBeenLastCalledWith("waypoint", pilot, system);

    fireEvent.contextMenu(screen.getByText("trigger"));
    fireEvent.click(item(/Show info/));
    expect(actions.send).toHaveBeenLastCalledWith("information", pilot, system);

    fireEvent.contextMenu(screen.getByText("trigger"));
    fireEvent.click(item(/Copy name/));
    expect(actions.copyName).toHaveBeenCalledExactlyOnceWith(system);
  });

  it("asks whose game shows the information when there are several", () => {
    const scout: MenuCharacter = { id: 90000002, name: "Scout", online: null };
    const actions = open([pilot, scout]);
    fireEvent.click(item(/Show info/));
    expect(actions.send).not.toHaveBeenCalled();
    openSubmenu(/Show info/);
    fireEvent.click(item(/Scout/));
    expect(actions.send).toHaveBeenCalledExactlyOnceWith("information", scout, system);
  });

  it("sends a destination or waypoint to everyone who is not offline by one pick", () => {
    const scout: MenuCharacter = { id: 90000002, name: "Scout", online: null };
    const resting: MenuCharacter = { id: 90000003, name: "Resting", online: false };
    const actions = open([pilot, scout, resting]);
    openSubmenu(/Set destination/);
    fireEvent.click(item(/All characters/));
    expect(actions.send.mock.calls).toEqual([
      ["destination", pilot, system],
      ["destination", scout, system],
    ]);

    fireEvent.contextMenu(screen.getByText("trigger"));
    openSubmenu(/Show info/);
    expect(screen.queryByRole("menuitem", { name: /All characters/ })).toBeNull();
  });

  it("cannot pick everyone when all are offline, and has no such item for one character", () => {
    const actions = open([
      { ...pilot, online: false },
      { id: 90000002, name: "Scout", online: false },
    ]);
    openSubmenu(/Add waypoint/);
    fireEvent.click(item(/All characters/));
    expect(actions.send).not.toHaveBeenCalled();

    cleanup();
    open([pilot]);
    openSubmenu(/Add waypoint/);
    expect(screen.queryByRole("menuitem", { name: /All characters/ })).toBeNull();
  });

  it("dims an offline character, who cannot be picked", () => {
    const actions = open([{ ...pilot, online: false }]);

    expect(item(/Show info/).getAttribute("data-disabled")).toBe("");
    openSubmenu(/Set destination/);
    const character = item(/Test Pilot/);
    expect(character.getAttribute("aria-disabled")).toBe("true");
    expect(character.textContent).toContain("offline");
    fireEvent.click(character);

    expect(actions.send).not.toHaveBeenCalled();
  });

  it("has no in-game commands while logged out", () => {
    open([]);

    expect(screen.queryByRole("menuitem", { name: /destination|waypoint|Show info/ })).toBeNull();
    expect(item(/Copy name/)).toBeDefined();
  });

  it("is just its trigger without actions", () => {
    render(
      <SystemMenu system={system}>
        <p>bare</p>
      </SystemMenu>,
      { wrapper: I18nProvider },
    );
    fireEvent.contextMenu(screen.getByText("bare"));

    expect(screen.queryByRole("menu")).toBeNull();
  });
});
