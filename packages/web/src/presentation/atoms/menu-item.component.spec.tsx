import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { MenuItem, MenuItemLink } from "./menu-item.component";

it("keeps what the menu's library sets, and gives a link the same look", () => {
  render(
    <>
      <MenuItem role="menuitem" data-disabled="">
        Copy name
      </MenuItem>
      <MenuItemLink role="menuitem" href="#/about">
        About
      </MenuItemLink>
    </>,
  );

  const item = screen.getByRole("menuitem", { name: "Copy name" });
  const link = screen.getByRole("menuitem", { name: "About" });
  expect(item.hasAttribute("data-disabled")).toBe(true);
  expect(link.getAttribute("href")).toBe("#/about");
  expect(link.className).toBe(item.className);
});
