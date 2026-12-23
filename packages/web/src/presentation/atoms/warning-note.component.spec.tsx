import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { WarningNote } from "./warning-note.component";

it("says what does not work, with the way to fix it", () => {
  render(
    <WarningNote>
      Not working. <a href="#/settings">Fix it</a>
    </WarningNote>,
  );

  expect(screen.getByRole("status").textContent).toBe("Not working. Fix it");
  expect(screen.getByRole("link", { name: "Fix it" })).toBeDefined();
});
