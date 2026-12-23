import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { Notice } from "./notice.component";

it.each([
  ["danger", "alert"],
  ["ok", "status"],
] as const)("announces the message (%s) and reports the close button", (tone, role) => {
  const onDismiss = vi.fn();
  render(
    <Notice tone={tone} onDismiss={onDismiss}>
      Something happened.
    </Notice>,
    { wrapper: I18nProvider },
  );

  expect(screen.getByRole(role).textContent).toContain("Something happened.");
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(onDismiss).toHaveBeenCalledOnce();
});
