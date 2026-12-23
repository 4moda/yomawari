import { fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { AccountMenu, CharacterEntry } from "./account-menu.component";

const session = {
  characterId: 91000001,
  characterName: "Some Pilot",
  scopes: [],
  createdAt: "2026-12-08T12:00:00.000Z",
  expiresAt: "2027-01-07T12:00:00.000Z",
};

function Harness() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLElement>(null);
  return (
    <AccountMenu
      session={session}
      open={open}
      onOpenChange={setOpen}
      trigger={trigger}
      characters={<CharacterEntry characterId={91000001} name="Some Pilot" />}
    >
      <button type="button">Action</button>
    </AccountMenu>
  );
}

function show() {
  render(<Harness />, { wrapper: I18nProvider });
  return screen.getByLabelText("Characters: Some Pilot");
}

const action = () => screen.queryByRole("button", { name: "Action" });

describe("AccountMenu", () => {
  it("opens the characters and the actions under the portrait", async () => {
    const trigger = show();
    expect(trigger.getAttribute("title")).toBe("Characters: Some Pilot");
    expect(trigger.getAttribute("aria-haspopup")).toBe("true");
    expect(action()).toBeNull();

    fireEvent.click(trigger);
    // The browser tells of the opening a moment later.
    expect((await screen.findByRole("list", { name: "Characters" })).textContent).toBe(
      "Some Pilot",
    );
    expect(action()).not.toBeNull();
  });

  it("closes on Esc, the focus on the portrait, and on a press elsewhere", async () => {
    const trigger = show();
    fireEvent.click(trigger);
    (await screen.findByRole("button", { name: "Action" })).focus();
    fireEvent.keyDown(document.activeElement ?? trigger, { key: "Escape" });
    expect(action()).toBeNull();
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    await screen.findByRole("button", { name: "Action" });
    fireEvent.pointerDown(document.body);
    expect(action()).toBeNull();
  });

  it("shows a figure when the portrait cannot be read", () => {
    const trigger = show();
    const image = trigger.querySelector("img");
    if (image === null) throw new Error("no portrait");
    expect(image.getAttribute("src")).toBe(
      "https://images.evetech.net/characters/91000001/portrait?size=32",
    );

    fireEvent.error(image);
    expect(trigger.querySelector("img")).toBeNull();
    expect(trigger.querySelector("svg")).not.toBeNull();
  });
});
