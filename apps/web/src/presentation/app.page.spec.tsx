import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AppPage } from "./app.page";

afterEach(cleanup);

describe("AppPage", () => {
  it("shows the app title as the main heading", () => {
    render(<AppPage />);

    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("yomawari");
  });

  it("puts the content in the main landmark", () => {
    render(<AppPage />);

    expect(screen.getByRole("main").contains(screen.getByRole("heading"))).toBe(true);
  });
});
