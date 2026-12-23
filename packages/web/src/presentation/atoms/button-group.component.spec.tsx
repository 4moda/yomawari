import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { ButtonGroup } from "./button-group.component";
import { IconButton } from "./icon-button.component";

it("is a labelled group of its buttons", () => {
  render(
    <ButtonGroup label="Zoom">
      <IconButton label="Zoom in" />
    </ButtonGroup>,
  );

  const group = screen.getByRole("group", { name: "Zoom" });
  expect(group.contains(screen.getByRole("button", { name: "Zoom in" }))).toBe(true);
});
