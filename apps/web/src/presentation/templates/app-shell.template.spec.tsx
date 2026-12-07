import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AppShellTemplate } from "./app-shell.template";

describe("AppShellTemplate", () => {
  it("puts the header, the children and the footer in their landmarks", () => {
    render(
      <AppShellTemplate header={<span>header</span>} footer={<span>footer</span>}>
        <span>body</span>
      </AppShellTemplate>,
    );

    expect(screen.getByRole("banner").textContent).toBe("header");
    expect(screen.getByRole("main").textContent).toBe("body");
    expect(screen.getByRole("contentinfo").textContent).toBe("footer");
  });

  it("leaves the footer out when none is given", () => {
    render(
      <AppShellTemplate header={<span>header</span>}>
        <span>body</span>
      </AppShellTemplate>,
    );

    expect(screen.queryByRole("contentinfo")).toBeNull();
  });
});
