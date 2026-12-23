import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ItemButton } from "./item-button.component";

it("is a button that can be marked as the current one", () => {
  const onClick = vi.fn();
  render(
    <ItemButton aria-current onClick={onClick}>
      Alerts
    </ItemButton>,
  );

  const item = screen.getByRole("button", { name: "Alerts", current: true });
  expect(item.getAttribute("type")).toBe("button");
  fireEvent.click(item);
  expect(onClick).toHaveBeenCalledOnce();
});
