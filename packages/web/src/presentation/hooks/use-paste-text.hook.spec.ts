import { fireEvent, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePasteText } from "./use-paste-text.hook";

const paste = (target: Element, text: string) =>
  fireEvent.paste(target, { clipboardData: { getData: () => text } });

describe("usePasteText", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it("hands over pasted text, but not an empty one", () => {
    const onText = vi.fn();
    renderHook(() => {
      usePasteText(true, onText);
    });

    paste(document.body, "Pilot Alpha");
    paste(document.body, " \n ");

    expect(onText.mock.calls).toEqual([["Pilot Alpha"]]);
  });

  it.each(["<input>", "<textarea></textarea>", "<div contenteditable></div>", "<dialog></dialog>"])(
    "leaves a paste into %s alone",
    (html) => {
      const onText = vi.fn();
      renderHook(() => {
        usePasteText(true, onText);
      });
      document.body.innerHTML = html;

      expect(paste(document.body.firstElementChild as Element, "Pilot Alpha")).toBe(true);
      expect(onText).not.toHaveBeenCalled();
    },
  );

  it("does nothing while disabled", () => {
    const onText = vi.fn();
    renderHook(() => {
      usePasteText(false, onText);
    });

    paste(document.body, "Pilot Alpha");

    expect(onText).not.toHaveBeenCalled();
  });
});
