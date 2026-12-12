import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AppShellTemplate } from "./app-shell.template";

describe("AppShellTemplate", () => {
  it("puts the header and the children in their landmarks", () => {
    render(
      <AppShellTemplate header={<span>header</span>}>
        <span>body</span>
      </AppShellTemplate>,
    );

    expect(screen.getByRole("banner").textContent).toBe("header");
    expect(screen.getByRole("main").textContent).toBe("body");
    expect(screen.queryByRole("contentinfo")).toBeNull();
  });

  it("drops the main area's padding when flush", () => {
    const { rerender } = render(
      <AppShellTemplate header={<span>header</span>}>
        <span>body</span>
      </AppShellTemplate>,
    );
    expect(screen.getByRole("main").className).not.toMatch(/flush/);

    rerender(
      <AppShellTemplate header={<span>header</span>} flush>
        <span>body</span>
      </AppShellTemplate>,
    );
    expect(screen.getByRole("main").className).toMatch(/flush/);
  });
});
