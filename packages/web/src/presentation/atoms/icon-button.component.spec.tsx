import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { IconButton, IconLink } from "./icon-button.component";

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

it("gives a link the same look", () => {
  render(
    <>
      <IconButton label="Close" />
      <IconLink label="Settings" href="#/settings" />
    </>,
  );

  const link = screen.getByRole("link", { name: "Settings" });
  expect(link.getAttribute("href")).toBe("#/settings");
  expect(link.className).toBe(screen.getByRole("button", { name: "Close" }).className);
});
