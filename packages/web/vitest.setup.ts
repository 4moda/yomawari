import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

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

// Unmount what each test rendered, so tests do not see each other's DOM.
afterEach(cleanup);
