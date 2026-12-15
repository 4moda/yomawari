import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { MapSearch } from "./map-search.component";

const jita = {
  id: 30000142,
  name: "Jita",
  securityStatus: 0.945913,
  securityBand: "high",
} as const;

function show(shortcut = true) {
  const handlers = { onTextChange: vi.fn(), onPick: vi.fn() };
  render(
    <>
      <MapSearch
        text="ji"
        result={{ status: "ok", value: { systemMatches: [jita] } }}
        shortcut={shortcut}
        {...handlers}
      />
      <textarea aria-label="Elsewhere" />
    </>,
    { wrapper: I18nProvider },
  );
  return handlers;
}

const button = () => screen.getByRole("button", { name: "Search systems" });
const box = () => screen.queryByLabelText("Find a system");

describe("MapSearch", () => {
  it("opens the box focused by the button, and closes it by the button", () => {
    show();
    expect(box()).toBeNull();

    fireEvent.click(button());
    expect(document.activeElement).toBe(box());
    expect(button().getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(button());
    expect(box()).toBeNull();
  });

  it("closes on Escape, empties the text and gives the button the focus", () => {
    const { onTextChange } = show();
    fireEvent.click(button());

    fireEvent.keyDown(screen.getByLabelText("Find a system"), { key: "Escape" });

    expect(box()).toBeNull();
    expect(onTextChange).toHaveBeenCalledWith("");
    expect(document.activeElement).toBe(button());
  });

  it("closes on a pick and reports it", () => {
    const { onPick } = show();
    fireEvent.click(button());

    fireEvent.keyDown(screen.getByLabelText("Find a system"), { key: "Enter" });

    expect(onPick).toHaveBeenCalledWith(jita);
    expect(box()).toBeNull();
  });

  it("closes and empties the text on a press elsewhere, not on one inside", () => {
    const { onTextChange } = show();
    fireEvent.click(button());

    fireEvent.pointerDown(screen.getByRole("button", { name: "Jita 0.9" }));
    expect(box()).not.toBeNull();

    fireEvent.pointerDown(screen.getByLabelText("Elsewhere"));
    expect(box()).toBeNull();
    expect(onTextChange).toHaveBeenCalledWith("");
    // The focus is left to the press.
    expect(document.activeElement).not.toBe(button());
  });

  it('opens on "/", but not while typing elsewhere or with a modifier', () => {
    show();

    fireEvent.keyDown(screen.getByLabelText("Elsewhere"), { key: "/" });
    fireEvent.keyDown(document.body, { key: "/", ctrlKey: true });
    expect(box()).toBeNull();

    // false: the key was taken, so "/" is not typed.
    expect(fireEvent.keyDown(document.body, { key: "/" })).toBe(false);
    expect(document.activeElement).toBe(box());
  });

  it('leaves "/" alone without the shortcut', () => {
    show(false);

    fireEvent.keyDown(document.body, { key: "/" });

    expect(box()).toBeNull();
  });
});
