import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { JumpCount } from "./jump-count.component";

it.each([
  [0, "0 jumps"],
  [1, "1 jump"],
])("says %i as %s", (jumps, text) => {
  const { container } = render(<JumpCount jumps={jumps} tone="danger" />, {
    wrapper: I18nProvider,
  });

  expect(container.textContent).toBe(text);
});

it("makes up no number when it is not known", () => {
  render(<JumpCount jumps={null} tone="intel" />, { wrapper: I18nProvider });

  expect(screen.getByRole("img", { name: "Distance unknown" }).textContent).toBe("?");
});
