import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { StepList } from "./step-list.component";

it("numbers the steps, and ticks those done", () => {
  render(<StepList steps={[{ text: "First", done: true }, { text: "Second" }]} />, {
    wrapper: I18nProvider,
  });

  const [first, second] = screen.getAllByRole("listitem");
  expect(first?.textContent).toBe("First");
  expect(first?.contains(screen.getByRole("img", { name: "Done" }))).toBe(true);
  expect(second?.textContent).toBe("2Second");
});
