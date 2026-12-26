import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { Loading } from "./loading.component";

it("says what is awaited, and hides the stand-in rows from screen readers", () => {
  render(<Loading label="Loading kills…" rows={3} hint="Meanwhile, search." />);

  expect(screen.getByRole("status").textContent).toBe("Loading kills…");
  const rows = screen.getAllByTestId("loading-row");
  expect(rows).toHaveLength(3);
  expect(rows.every((row) => row.getAttribute("aria-hidden") === "true")).toBe(true);
  expect(screen.getByText("Meanwhile, search.")).toBeDefined();
});

it("shows no rows or hint unless asked", () => {
  const { container } = render(<Loading label="Loading…" />);
  expect(container.textContent).toBe("Loading…");
  expect(screen.queryByTestId("loading-row")).toBeNull();
});
