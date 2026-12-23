import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { VolumeSlider } from "./volume-slider.component";

it("tells each move, and apart from them the value it was let go at", () => {
  const onChange = vi.fn();
  const onChosen = vi.fn();
  render(
    <VolumeSlider label="Volume" min={0} value={50} onChange={onChange} onChosen={onChosen} />,
  );
  const slider = screen.getByRole("slider", { name: "Volume" });

  fireEvent.input(slider, { target: { value: "70" } });
  expect(onChange).toHaveBeenCalledExactlyOnceWith(70);
  expect(onChosen).not.toHaveBeenCalled();

  slider.dispatchEvent(new Event("change", { bubbles: true }));
  expect(onChosen).toHaveBeenCalledOnce();
});
