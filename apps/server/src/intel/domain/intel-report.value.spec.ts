import { describe, expect, it } from "vitest";
import type { IntelLine } from "./intel-report.value";

describe("IntelLine", () => {
  it("is a report or the reason it is not one", () => {
    const line: IntelLine = { kind: "chat" };

    expect(line.kind).toBe("chat");
  });
});
