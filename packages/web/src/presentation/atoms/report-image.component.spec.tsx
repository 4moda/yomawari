import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ReportImage } from "./report-image.component";

describe("ReportImage", () => {
  it("shows the picture, and the first letter when it cannot be loaded", () => {
    render(<ReportImage src="https://images.test/a" label="some Alliance" alt="some Alliance" />);

    const image = screen.getByRole("img", { name: "some Alliance" });
    expect(image.getAttribute("src")).toBe("https://images.test/a");
    fireEvent.error(image);

    expect(screen.getByRole("img", { name: "some Alliance" }).textContent).toBe("S");
  });

  it("can be small", () => {
    render(<ReportImage src="https://images.test/a" label="a" alt="a" small />);

    expect(screen.getByRole("img").className).toContain("small");
  });

  it("shows the letter without asking for a picture when there is none", () => {
    const { container } = render(<ReportImage src={null} label="npc" alt="" />);

    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toBe("N");
    expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  });
});
