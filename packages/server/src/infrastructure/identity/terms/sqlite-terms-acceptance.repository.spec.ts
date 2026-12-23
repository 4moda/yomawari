import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { toOwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import { SqliteTermsAcceptanceRepository } from "./sqlite-terms-acceptance.repository";

const owner = toOwnerId("character:90000001");
const other = toOwnerId("character:90000002");
const accepted = { ownerId: owner, version: "2026-01-01", acceptedAt: new Date("2026-01-02") };

describe("SqliteTermsAcceptanceRepository", () => {
  it("round trips, replaces and deletes only the owner's", async () => {
    const db = new DatabaseSync(":memory:");
    const store = new SqliteTermsAcceptanceRepository(db);
    expect(await store.get(owner)).toBeNull();
    await store.put(accepted);
    await store.put({ ...accepted, ownerId: other });
    // A second repository on the same file keeps the table.
    expect(await new SqliteTermsAcceptanceRepository(db).get(owner)).toEqual(accepted);
    await store.put({ ...accepted, version: "2026-02-01" });
    expect((await store.get(owner))?.version).toBe("2026-02-01");
    await store.delete(owner);
    await store.delete(owner);
    expect(await store.get(owner)).toBeNull();
    expect(await store.get(other)).not.toBeNull();
  });

  it("reads another shape as not accepted, and rejects a broken row", async () => {
    const db = new DatabaseSync(":memory:");
    const store = new SqliteTermsAcceptanceRepository(db);
    await store.put(accepted);
    db.exec("UPDATE terms_acceptances SET shape = 2");
    expect(await store.get(owner)).toBeNull();
    db.exec("UPDATE terms_acceptances SET shape = 1, body = '{}'");
    await expect(store.get(owner)).rejects.toThrow();
  });
});
