import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CharacterPortrait } from "./character-portrait.component";

describe("CharacterPortrait", () => {
  it("is decoration beside a name", () => {
    const { container } = render(<CharacterPortrait characterId={90000001} size={28} />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(container.querySelector("img")?.src).toContain("/90000001/");
  });

  it("says who it is on its own, also when the picture does not load", () => {
    render(<CharacterPortrait characterId={90000001} size={16} name="Test Pilot" />);
    const picture = screen.getByRole("img", { name: "Test Pilot" });
    fireEvent.error(picture);
    expect(screen.getByRole("img", { name: "Test Pilot" }).tagName).toBe("svg");
  });
});
