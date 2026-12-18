import { describe, expect, it } from "vitest";
import {
  createGangPolicy,
  DEFAULT_GANG_MEMORY_WINDOW_MS,
  DEFAULT_GANG_MIN_MEMBERS,
  DEFAULT_GANG_POLICY,
} from "./gang-policy.value";

describe("createGangPolicy", () => {
  it("creates the frozen default policy (2 hours, 3 members)", () => {
    expect(DEFAULT_GANG_POLICY).toEqual({
      memoryWindowMs: DEFAULT_GANG_MEMORY_WINDOW_MS,
      minMembers: DEFAULT_GANG_MIN_MEMBERS,
    });
    expect(DEFAULT_GANG_POLICY.memoryWindowMs).toBe(2 * 60 * 60 * 1000);
    expect(DEFAULT_GANG_POLICY.minMembers).toBe(3);
    expect(Object.isFrozen(DEFAULT_GANG_POLICY)).toBe(true);
  });

  it("supports custom overrides", () => {
    const policy = createGangPolicy({ memoryWindowMs: 30 * 60 * 1000, minMembers: 2 });
    expect(policy).toEqual({ memoryWindowMs: 30 * 60 * 1000, minMembers: 2 });
    expect(Object.isFrozen(policy)).toBe(true);
  });

  it("rejects non-positive memoryWindowMs or minMembers below 2", () => {
    expect(() => createGangPolicy({ memoryWindowMs: 0 })).toThrow(RangeError);
    expect(() => createGangPolicy({ memoryWindowMs: -1 })).toThrow(RangeError);
    expect(() => createGangPolicy({ memoryWindowMs: 1.5 })).toThrow(RangeError);
    expect(() => createGangPolicy({ minMembers: 1 })).toThrow(RangeError);
    expect(() => createGangPolicy({ minMembers: 0 })).toThrow(RangeError);
    expect(() => createGangPolicy({ minMembers: 2.5 })).toThrow(RangeError);
  });
});
