import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

// jsdom has no ResizeObserver, and react-resizable-panels needs one. It never reports a size here;
// a test that needs sizes stubs its own.
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// jsdom has the dialog element without its methods. Only what the app uses: open and close, with
// the close event. The focus, Esc and the backdrop are the browser's, and tested by the E2E tests.
// Some specs run without a DOM.
if (typeof HTMLDialogElement !== "undefined") {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    if (!this.open) return;
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
}

// jsdom has no popovers. Only showing and hiding from code, with the event of the latter.
if (typeof HTMLElement !== "undefined") {
  HTMLElement.prototype.showPopover = () => undefined;
  HTMLElement.prototype.hidePopover = function () {
    this.dispatchEvent(Object.assign(new Event("toggle"), { newState: "closed" }));
  };
}

// Tests that do not exercise animation choose reduced motion explicitly. Other media features
// keep jsdom's behavior, and the glide tests can opt in to motion with their own clock.
beforeEach(() => {
  if (typeof matchMedia !== "function") return;
  const nativeMatchMedia = matchMedia.bind(window);
  vi.stubGlobal("matchMedia", (query: string) => {
    const result = nativeMatchMedia(query);
    if (query === "(prefers-reduced-motion: no-preference)") {
      Object.defineProperty(result, "matches", { value: false });
    } else if (query === "(prefers-reduced-motion: reduce)") {
      Object.defineProperty(result, "matches", { value: true });
    }
    return result;
  });
});

afterEach(() => {
  // Unmount while the same browser doubles are still in scope.
  cleanup();
  vi.unstubAllGlobals();
});
