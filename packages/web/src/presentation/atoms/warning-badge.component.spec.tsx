import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { WarningBadge } from "./warning-badge.component";

it("is hidden from screen readers", () => {
  const { container } = render(<WarningBadge />);

  expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
});
