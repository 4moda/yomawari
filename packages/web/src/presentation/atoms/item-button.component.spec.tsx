import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ItemButton, ItemLink } from "./item-button.component";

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

it("gives a link the same look", () => {
  render(
    <>
      <ItemButton>Log out</ItemButton>
      <ItemLink href="/login">Log in again</ItemLink>
    </>,
  );

  const link = screen.getByRole("link", { name: "Log in again" });
  expect(link.className).toBe(screen.getByRole("button", { name: "Log out" }).className);
});
