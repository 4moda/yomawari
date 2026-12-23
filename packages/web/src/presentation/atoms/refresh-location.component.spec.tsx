import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { RefreshLocation } from "./refresh-location.component";

it("is a named icon button that asks for the location", () => {
  const onRefresh = vi.fn();
  render(<RefreshLocation onRefresh={onRefresh} />, { wrapper: I18nProvider });

  const button = screen.getByRole("button", { name: "Refresh location" });
  expect(button.getAttribute("title")).toBe("Refresh location");
  expect(button.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");

  fireEvent.click(button);
  expect(onRefresh).toHaveBeenCalledOnce();
});
