import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// jsdom has no ResizeObserver, and react-resizable-panels needs one. It never reports a size here;
// a test that needs sizes stubs its own.
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// Unmount what each test rendered, so tests do not see each other's DOM.
afterEach(cleanup);
