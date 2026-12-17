import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { displaySecurity, SecurityBadge } from "./security-badge.component";

describe("displaySecurity", () => {
  it.each([
    [0.945913, 0.9],
    [0.95, 1],
    [0.45, 0.5],
    [0.449, 0.4],
    [0.05, 0.1],
    [0.04, 0.1], // never shown as 0.0 while it is low-sec
    [0.0001, 0.1],
    [0, 0],
    [-0.04, 0], // not -0.0
    [-0.0, 0],
    [-0.2, -0.2],
    [-0.99, -1],
    // A2V6-6 (-0.85): negative halves round up, towards 0. NOT verified in game yet.
    [-0.85, -0.8],
  ])("shows %s as %s", (raw, shown) => {
    expect(Object.is(displaySecurity(raw), shown)).toBe(true);
  });
});

describe("SecurityBadge", () => {
  it("shows one decimal and never a minus sign on zero", () => {
    render(
      <>
        <SecurityBadge securityStatus={1} band="high" />
        <SecurityBadge securityStatus={-0.01} band="null" />
        <SecurityBadge securityStatus={0.01} band="low" />
      </>,
      { wrapper: I18nProvider },
    );

    expect(screen.getByText("1.0")).toBeDefined();
    expect(screen.getByText("0.0")).toBeDefined();
    expect(screen.getByText("0.1")).toBeDefined();
  });

  it("styles the number by its band", () => {
    render(<SecurityBadge securityStatus={-0.5} band="null" />, { wrapper: I18nProvider });

    expect(screen.getByText("-0.5").className).toMatch(/null/);
  });
});
