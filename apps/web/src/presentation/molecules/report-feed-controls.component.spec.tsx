import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { FeedFilter } from "../../domain/report-feed.service";
import { I18nProvider } from "../providers/i18n.provider";
import { ReportFeedControls } from "./report-feed-controls.component";

const filter: FeedFilter = { sort: "nearest", kind: "all", maxJumps: 5, text: "" };

function show(located: boolean) {
  const onChange = vi.fn<(next: FeedFilter) => void>();
  render(<ReportFeedControls filter={filter} onChange={onChange} located={located} />, {
    wrapper: I18nProvider,
  });
  const select = (name: string) => screen.getByRole<HTMLSelectElement>("combobox", { name });
  return { onChange, select };
}

describe("ReportFeedControls", () => {
  it("reports each change of the sort and the filters", () => {
    const { onChange, select } = show(true);

    fireEvent.change(select("Sort"), { target: { value: "newest" } });
    fireEvent.change(select("Kind"), { target: { value: "losses" } });
    fireEvent.change(select("Distance"), { target: { value: "" } });
    fireEvent.change(screen.getByRole("searchbox", { name: "System or pilot" }), {
      target: { value: "jita" },
    });

    expect(onChange.mock.calls.map(([next]) => next)).toEqual([
      { ...filter, sort: "newest" },
      { ...filter, kind: "losses" },
      { ...filter, maxJumps: null },
      { ...filter, text: "jita" },
    ]);
  });

  it("offers no jumps and no nearest sort without a known location", () => {
    const { select } = show(false);

    expect(select("Sort").value).toBe("newest");
    expect(screen.getByRole<HTMLOptionElement>("option", { name: "Nearest" }).disabled).toBe(true);
    expect(select("Distance").disabled).toBe(true);
    expect(select("Distance").value).toBe("");
  });
});
