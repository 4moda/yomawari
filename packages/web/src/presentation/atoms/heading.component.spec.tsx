import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { Heading } from "./heading.component";

it("keeps the outline level apart from the look, and passes on attributes", () => {
  render(
    <Heading as="h3" size="title" id="name">
      Name
    </Heading>,
  );

  const heading = screen.getByRole("heading", { level: 3, name: "Name" });
  expect(heading.id).toBe("name");
  expect(heading.className).toContain("title");
});
