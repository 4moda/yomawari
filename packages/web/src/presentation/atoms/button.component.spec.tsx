import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Button, LinkButton } from "./button.component";

it("does not submit the form around it unless asked to", () => {
  const onSubmit = vi.fn((event: { preventDefault: () => void }) => {
    event.preventDefault();
  });
  render(
    <form onSubmit={onSubmit}>
      <Button>Add</Button>
      <Button type="submit" variant="primary">
        Save
      </Button>
    </form>,
  );

  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  expect(onSubmit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(onSubmit).toHaveBeenCalledOnce();
});

it("gives a link the look of the same button", () => {
  render(
    <>
      <Button variant="danger">Delete</Button>
      <LinkButton variant="danger" href="#/about">
        About
      </LinkButton>
    </>,
  );

  const link = screen.getByRole("link", { name: "About" });
  expect(link.getAttribute("href")).toBe("#/about");
  expect(link.className).toBe(screen.getByRole("button", { name: "Delete" }).className);
});
