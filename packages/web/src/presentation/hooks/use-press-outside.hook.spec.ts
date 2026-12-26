import { fireEvent, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePressOutside } from "./use-press-outside.hook";

describe("usePressOutside", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it("tells of a press outside only, and only while active", () => {
    const element = document.createElement("div");
    const inside = document.createElement("button");
    element.append(inside);
    document.body.append(element);
    const onPress = vi.fn();
    const { rerender } = renderHook(
      ({ active }) => {
        usePressOutside({ current: element }, active, onPress);
      },
      { initialProps: { active: true } },
    );
    fireEvent.pointerDown(inside);
    expect(onPress).not.toHaveBeenCalled();
    fireEvent.pointerDown(document.body);
    expect(onPress).toHaveBeenCalledOnce();

    rerender({ active: false });
    fireEvent.pointerDown(document.body);
    expect(onPress).toHaveBeenCalledOnce();
  });
});
