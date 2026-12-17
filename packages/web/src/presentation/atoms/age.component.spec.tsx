import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Age } from "./age.component";

describe("Age", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts up each second, inside the words around it", () => {
    vi.useFakeTimers();
    vi.setSystemTime(34_000);
    const { container } = render(<Age at={0} format={(age) => `seen ${age} ago`} />);
    expect(container.textContent).toBe("seen 0:34 ago");

    act(() => {
      vi.advanceTimersByTime(120_000);
    });

    expect(container.textContent).toBe("seen 2:34 ago");
  });

  it("is an SVG text on the map", () => {
    const { container } = render(
      <svg>
        <Age as="text" at={Date.now()} />
      </svg>,
    );

    expect(container.querySelector("text")?.textContent).toBe("0:00");
  });
});
