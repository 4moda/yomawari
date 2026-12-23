import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useAlertVolume } from "./use-alert-volume.hook";

it("follows the volume of the sounds", () => {
  let volume = 50;
  let changed: () => void = () => undefined;
  const sound = {
    volume: () => volume,
    subscribe: (listener: () => void) => {
      changed = listener;
      return () => undefined;
    },
  };
  const { result } = renderHook(() => useAlertVolume(sound));
  expect(result.current).toBe(50);

  act(() => {
    volume = 80;
    changed();
  });
  expect(result.current).toBe(80);
});
