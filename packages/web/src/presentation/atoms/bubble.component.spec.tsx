import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { Bubble } from "./bubble.component";

it("tells a screen reader its text when it appears", () => {
  render(<Bubble tone="warning">Check your PC&apos;s clock.</Bubble>);

  const bubble = screen.getByRole("status");
  expect(bubble.textContent).toBe("Check your PC's clock.");
  expect(bubble.dataset.tone).toBe("warning");
  expect(bubble.dataset.tail).toBe("start");
});
