import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { SettingsBubble } from "./settings-bubble.component";

it("has a title and can be closed", () => {
  const onDismiss = vi.fn();
  render(
    <SettingsBubble tone="warning" title="Intel is not being read" onDismiss={onDismiss}>
      <button type="button">Resume reading</button>
    </SettingsBubble>,
    { wrapper: I18nProvider },
  );

  expect(screen.getByRole("heading", { name: "Intel is not being read" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Resume reading" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(onDismiss).toHaveBeenCalledOnce();
});
