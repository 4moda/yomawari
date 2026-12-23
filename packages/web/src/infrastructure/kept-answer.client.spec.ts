import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepAnswer } from "./kept-answer.client";

describe("keepAnswer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shares one load and loads again after the time is over", async () => {
    const load = vi.fn().mockResolvedValueOnce("first").mockResolvedValueOnce("second");
    const get = keepAnswer<string>(load, 1_000);

    expect(await Promise.all([get(), get()])).toEqual(["first", "first"]);
    vi.advanceTimersByTime(999);
    expect(await get()).toBe("first");
    vi.advanceTimersByTime(1);
    expect(await get()).toBe("second");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("does not keep a failure or an answer that is not usable", async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce("bad")
      .mockResolvedValue("good");
    const get = keepAnswer<string>(load, 1_000, (answer) => answer !== "bad");

    await expect(get()).rejects.toThrow("offline");
    expect(await get()).toBe("bad");
    expect(await get()).toBe("good");
    expect(await get()).toBe("good");
    expect(load).toHaveBeenCalledTimes(3);
  });
});
