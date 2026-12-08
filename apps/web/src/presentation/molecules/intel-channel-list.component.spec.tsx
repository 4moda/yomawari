import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { INTEL_CHANNEL_MAX_LENGTH, INTEL_CHANNELS_MAX } from "@yomawari/shared/settings";
import { I18nProvider } from "../providers/i18n.provider";
import { IntelChannelList, type IntelChannelError } from "./intel-channel-list.component";

function Harness({ initial = [] as readonly string[], disabled = false }) {
  const [channels, setChannels] = useState<readonly string[]>(initial);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<IntelChannelError | null>(null);
  return (
    <IntelChannelList
      channels={channels}
      draft={draft}
      error={error}
      disabled={disabled}
      onDraftChange={setDraft}
      onErrorChange={setError}
      onChange={setChannels}
    />
  );
}

describe("IntelChannelList", () => {
  it("shows an empty message when no channels are configured and links help via aria-describedby", () => {
    render(<Harness />, { wrapper: I18nProvider });

    expect(screen.getByText("No intel channels configured.")).toBeTruthy();
    const input = screen.getByLabelText("Add an intel channel");
    const help = screen.getByText("Chat channels to watch for intel reports.");
    expect(input.getAttribute("aria-describedby")).toBe(help.id);
  });

  it("adds trimmed channels via button and Enter key, and removes them", () => {
    const onSubmit = vi.fn();
    render(
      <form onSubmit={onSubmit}>
        <Harness />
      </form>,
      { wrapper: I18nProvider },
    );

    const input = screen.getByLabelText<HTMLInputElement>("Add an intel channel");
    fireEvent.change(input, { target: { value: "  Delve Intel  " } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    expect(screen.getByText("Delve Intel")).toBeTruthy();
    expect(input.value).toBe("");
    expect(screen.queryByText("No intel channels configured.")).toBeNull();

    // Pressing Enter adds the channel without submitting the surrounding form.
    fireEvent.change(input, { target: { value: "Querious Intel" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText("Querious Intel")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Remove Delve Intel" }));

    expect(screen.queryByText("Delve Intel")).toBeNull();
    expect(screen.getByText("Querious Intel")).toBeTruthy();
  });

  it("ignores Enter while an IME composition is active", () => {
    render(<Harness />, { wrapper: I18nProvider });
    const input = screen.getByLabelText<HTMLInputElement>("Add an intel channel");

    fireEvent.change(input, { target: { value: "Delve Intel" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });

    expect(screen.getByText("No intel channels configured.")).toBeTruthy();
    expect(input.value).toBe("Delve Intel");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("moves focus to a neighbouring remove button, or to the input when the list becomes empty", () => {
    render(<Harness initial={["Alpha", "Beta", "Gamma"]} />, { wrapper: I18nProvider });

    // Removing the middle item keeps focus at the same index (now Gamma).
    fireEvent.click(screen.getByRole("button", { name: "Remove Beta" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Remove Gamma" }));

    // Removing the last item moves focus to the new last item (Alpha).
    fireEvent.click(screen.getByRole("button", { name: "Remove Gamma" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Remove Alpha" }));

    // Removing the only remaining item moves focus to the add input.
    fireEvent.click(screen.getByRole("button", { name: "Remove Alpha" }));
    expect(document.activeElement).toBe(screen.getByLabelText("Add an intel channel"));
  });

  it("rejects empty, control-character, too-long, duplicate, and over-limit channels", () => {
    render(<Harness initial={["Delve Intel"]} />, { wrapper: I18nProvider });
    const input = screen.getByLabelText("Add an intel channel");
    const add = screen.getByRole("button", { name: "Add" });
    const help = screen.getByText("Chat channels to watch for intel reports.");

    // Empty / whitespace only
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.click(add);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("Enter a channel name.");
    expect(input.getAttribute("aria-describedby")).toBe(`${help.id} ${alert.id}`);

    // Control characters (checked before trimming)
    fireEvent.change(input, { target: { value: "Bad\u0007Name" } });
    fireEvent.click(add);
    expect(screen.getByRole("alert").textContent).toBe(
      "Channel names cannot contain control characters.",
    );

    // Too long
    fireEvent.change(input, { target: { value: "a".repeat(INTEL_CHANNEL_MAX_LENGTH + 1) } });
    fireEvent.click(add);
    expect(screen.getByRole("alert").textContent).toBe(
      `Channel names must be at most ${String(INTEL_CHANNEL_MAX_LENGTH)} characters.`,
    );

    // Case-insensitive duplicate
    fireEvent.change(input, { target: { value: "delve intel" } });
    fireEvent.click(add);
    expect(screen.getByRole("alert").textContent).toBe("That channel is already in the list.");

    // Typing again clears the inline error
    fireEvent.change(input, { target: { value: "Fresh Channel" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("rejects adding more than the maximum number of channels", () => {
    const full = Array.from({ length: INTEL_CHANNELS_MAX }, (_, i) => `Channel ${String(i + 1)}`);
    render(<Harness initial={full} />, { wrapper: I18nProvider });

    fireEvent.change(screen.getByLabelText("Add an intel channel"), {
      target: { value: "One Too Many" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    expect(screen.getByRole("alert").textContent).toBe(
      `You can add at most ${String(INTEL_CHANNELS_MAX)} intel channels.`,
    );
  });

  it("disables controls while saving", () => {
    render(<Harness initial={["Delve Intel"]} disabled />, { wrapper: I18nProvider });

    expect(screen.getByLabelText("Add an intel channel").hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Add" }).hasAttribute("disabled")).toBe(true);
    expect(
      screen.getByRole("button", { name: "Remove Delve Intel" }).hasAttribute("disabled"),
    ).toBe(true);
  });
});
