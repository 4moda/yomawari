import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { VolumeControl } from "./volume-control.component";

function show(on: boolean, locked = false) {
  const sound = {
    ready: () => !locked,
    unlock: vi.fn(),
    subscribe: () => () => undefined,
    play: vi.fn(),
    volume: () => 50,
    setVolume: vi.fn(),
    tryOut: vi.fn(),
  };
  const onChange = vi.fn();
  render(<VolumeControl sound={sound} on={on} onChange={onChange} locked={locked} />, {
    wrapper: I18nProvider,
  });
  return { sound, onChange, slider: screen.getByRole<HTMLInputElement>("slider") };
}

describe("VolumeControl", () => {
  it("mutes the sounds", () => {
    const { onChange, slider } = show(true);
    expect(slider.value).toBe("50");

    fireEvent.click(screen.getByRole("button", { name: "Mute alerts" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("turns them on again and lets one be heard", () => {
    const { sound, onChange, slider } = show(false);
    expect(slider.value).toBe("0");

    fireEvent.click(screen.getByRole("button", { name: "Unmute alerts" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(true);
    expect(sound.tryOut).toHaveBeenCalledOnce();
  });

  it("lets one be heard, and does not mute, while the browser holds the sound back", () => {
    const { sound, onChange } = show(true, true);

    fireEvent.click(screen.getByRole("button", { name: "Sound off — click to enable" }));
    expect(sound.tryOut).toHaveBeenCalledOnce();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("turns muted sounds on when the slider moves up", () => {
    const { sound, onChange, slider } = show(false);

    fireEvent.input(slider, { target: { value: "30" } });
    expect(sound.setVolume).toHaveBeenCalledWith(30);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("mutes at the left end once let go, and keeps the volume for later", () => {
    const { sound, onChange, slider } = show(true);

    fireEvent.input(slider, { target: { value: "0" } });
    expect(slider.value).toBe("0");
    expect(onChange).not.toHaveBeenCalled();

    fireEvent(slider, new Event("change", { bubbles: true }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(false);
    expect(sound.setVolume).not.toHaveBeenCalled();
  });
});
