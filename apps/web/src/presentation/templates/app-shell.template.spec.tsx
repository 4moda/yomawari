import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AppShellTemplate } from "./app-shell.template";

describe("AppShellTemplate", () => {
  it("puts the header in the banner and the children in the main landmark", () => {
    render(
      <AppShellTemplate header={<span>header</span>}>
        <span>body</span>
      </AppShellTemplate>,
    );

    expect(screen.getByRole("banner").textContent).toBe("header");
    expect(screen.getByRole("main").textContent).toBe("body");
  });
});
