import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { IconButton } from "./icon-button.component";

it("is a button named by its label", () => {
  const onClick = vi.fn();
  render(
    <IconButton label="Close" onClick={onClick}>
      <svg aria-hidden />
    </IconButton>,
  );

  const button = screen.getByRole("button", { name: "Close" });
  expect(button.getAttribute("type")).toBe("button");
  fireEvent.click(button);
  expect(onClick).toHaveBeenCalledOnce();
});
