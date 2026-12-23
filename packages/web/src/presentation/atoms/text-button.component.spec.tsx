import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TextButton } from "./text-button.component";

it("is a button that can say whether it is open", () => {
  const onClick = vi.fn();
  render(
    <TextButton aria-expanded={false} onClick={onClick}>
      by 14 friends
    </TextButton>,
  );

  const button = screen.getByRole("button", { name: "by 14 friends", expanded: false });
  expect(button.getAttribute("type")).toBe("button");
  fireEvent.click(button);
  expect(onClick).toHaveBeenCalledOnce();
});
