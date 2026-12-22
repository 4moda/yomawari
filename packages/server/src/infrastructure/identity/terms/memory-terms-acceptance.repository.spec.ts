import { describe, expect, it } from "vitest";
import { toOwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import { MemoryTermsAcceptanceRepository } from "./memory-terms-acceptance.repository";

const owner = toOwnerId("character:90000001");
const accepted = { ownerId: owner, version: "2026-01-01", acceptedAt: new Date("2026-01-02") };

describe("MemoryTermsAcceptanceRepository", () => {
  it("round trips, replaces and deletes by owner", async () => {
    const store = new MemoryTermsAcceptanceRepository();
    expect(await store.get(owner)).toBeNull();
    await store.put(accepted);
    expect(await store.get(owner)).toEqual(accepted);
    await store.put({ ...accepted, version: "2026-02-01" });
    expect((await store.get(owner))?.version).toBe("2026-02-01");
    await store.delete(owner);
    await store.delete(owner);
    expect(await store.get(owner)).toBeNull();
  });
});
