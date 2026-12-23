import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { Text } from "./text.component";

it("is a paragraph of body text by default", () => {
  render(<Text>Hello</Text>);

  const text = screen.getByText("Hello");
  expect(text.tagName).toBe("P");
  expect(text.className).toMatch(/body.*normal/);
  expect(text.className).not.toContain("strong");
});

it("can be another element, with its attributes, and look different", () => {
  render(
    <>
      <Text as="label" size="medium" tone="danger" strong oneLine htmlFor="field">
        Name
      </Text>
      <input id="field" />
    </>,
  );

  expect(screen.getByLabelText("Name")).toBe(screen.getByRole("textbox"));
  expect(screen.getByText("Name").className).toMatch(/medium.*danger.*strong.*one-line/);
});
