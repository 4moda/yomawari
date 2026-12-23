import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { Tag } from "./tag.component";

it("shows its text", () => {
  render(<Tag>Bubble</Tag>);

  expect(screen.getByText("Bubble").tagName).toBe("SPAN");
});
