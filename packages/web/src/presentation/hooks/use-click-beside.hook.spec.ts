import { fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { expect, it, vi } from "vitest";
import { useClickBeside } from "./use-click-beside.hook";

it("counts only a press and a release that are both on the backdrop", () => {
  const onClickBeside = vi.fn();
  function Dialog() {
    const handlers = useClickBeside(onClickBeside);
    return createElement("dialog", { open: true, ...handlers }, createElement("p", {}, "inside"));
  }
  render(createElement(Dialog));
  const dialog = screen.getByRole("dialog");
  const inside = screen.getByText("inside");
  const drag = (from: Element, to: Element, target: Element) => {
    fireEvent.pointerDown(from);
    fireEvent.pointerUp(to);
    fireEvent.click(target);
  };
  drag(inside, inside, inside);
  drag(inside, dialog, dialog);
  drag(dialog, inside, dialog);
  expect(onClickBeside).not.toHaveBeenCalled();
  drag(dialog, dialog, dialog);
  expect(onClickBeside).toHaveBeenCalledExactlyOnceWith(dialog);
});
