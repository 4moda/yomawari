import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CharacterState } from "../hooks/use-characters.hook";
import { I18nProvider } from "../providers/i18n.provider";
import { FollowPicker } from "./follow-picker.component";

const characters: CharacterState[] = [
  { id: 1, name: "Main", status: "located", systemId: 100 },
  { id: 2, name: "Scout", status: "offline", systemId: null },
];

function show(followedId: number | null) {
  const onFollow = vi.fn();
  render(<FollowPicker characters={characters} followedId={followedId} onFollow={onFollow} />, {
    wrapper: I18nProvider,
  });
  return onFollow;
}

describe("FollowPicker", () => {
  it("lists everyone, with who is not watched now, and follows the one picked", () => {
    const onFollow = show(null);
    const button = screen.getByRole("button", { name: "Follow a character" });
    expect(screen.queryByRole("list")).toBeNull();
    fireEvent.click(button);
    expect(screen.getAllByRole("listitem").map(({ textContent }) => textContent)).toEqual([
      "Main",
      "Scoutoffline",
    ]);
    fireEvent.click(screen.getByRole("button", { name: /^Scout/ }));
    expect(onFollow).toHaveBeenCalledExactlyOnceWith(2);
    expect(screen.queryByRole("list")).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it("says whom the map follows, and stops", () => {
    const onFollow = show(1);
    const button = screen.getByRole("button", { name: "Following Main" });
    expect(button.getAttribute("aria-pressed")).toBe("true");
    // The icon stays, with the face on it.
    expect(button.querySelector("svg.lucide-locate-fixed")).not.toBeNull();
    fireEvent.click(button);
    expect(screen.getByRole("button", { name: "Main" }).getAttribute("aria-current")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Stop following" }));
    expect(onFollow).toHaveBeenCalledExactlyOnceWith(null);
  });

  it("closes on Esc and on a press elsewhere, choosing nothing", () => {
    const onFollow = show(1);
    const button = screen.getByRole("button", { name: "Following Main" });
    fireEvent.click(button);
    fireEvent.keyDown(button, { key: "Escape" });
    expect(screen.queryByRole("list")).toBeNull();
    fireEvent.click(button);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("list")).toBeNull();
    expect(onFollow).not.toHaveBeenCalled();
  });
});
