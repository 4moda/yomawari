import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { toOwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import {
  emptyJumpBridgeSet,
  restoreJumpBridgeSet,
  type JumpBridgeSet,
} from "@yomawari/shared/domain/cartography/jump-bridge-set.entity";
import { SqliteJumpBridgeSetRepository } from "./sqlite-jump-bridge-set.repository";

const ownerA = toOwnerId("character:90000001");
const ownerB = toOwnerId("character:90000002");

function bridgeSet(
  ownerId = ownerA,
  pairs: readonly { from: number; to: number }[] = [
    { from: 30000142, to: 30004759 },
    { from: 30000139, to: 30000144 },
  ],
): JumpBridgeSet {
  return restoreJumpBridgeSet(ownerId, pairs);
}

describe("SqliteJumpBridgeSetRepository", () => {
  let folder: string | null = null;

  afterEach(async () => {
    if (folder !== null) await rm(folder, { recursive: true, force: true });
    folder = null;
  });

  it("gives null for an owner it does not have", async () => {
    const store = new SqliteJumpBridgeSetRepository(new DatabaseSync(":memory:"));

    expect(await store.get(ownerA)).toBeNull();
  });

  it("gives back the JumpBridgeSet it was given, by ownerId", async () => {
    const store = new SqliteJumpBridgeSetRepository(new DatabaseSync(":memory:"));
    const a = bridgeSet(ownerA);
    const b = emptyJumpBridgeSet(ownerB);
    await store.put(a);
    await store.put(b);

    expect(await store.get(ownerA)).toEqual(a);
    expect(await store.get(ownerB)).toEqual(b);
  });

  it("replaces a JumpBridgeSet under the same ownerId", async () => {
    const store = new SqliteJumpBridgeSetRepository(new DatabaseSync(":memory:"));
    await store.put(bridgeSet(ownerA));
    const updated = bridgeSet(ownerA, [{ from: 30000142, to: 30000144 }]);
    await store.put(updated);

    expect(await store.get(ownerA)).toEqual(updated);
  });

  it("deletes a JumpBridgeSet, and deleting a missing owner is not an error", async () => {
    const store = new SqliteJumpBridgeSetRepository(new DatabaseSync(":memory:"));
    await store.put(bridgeSet(ownerA));
    await store.delete(ownerA);
    await store.delete(ownerB);

    expect(await store.get(ownerA)).toBeNull();
  });

  it("keeps jump bridge sets in the database file with expires_at NULL", async () => {
    folder = await mkdtemp(join(tmpdir(), "yomawari-"));
    const path = join(folder, "test.sqlite");
    const first = new DatabaseSync(path);
    await new SqliteJumpBridgeSetRepository(first).put(bridgeSet(ownerA));
    const raw = first.prepare("SELECT expires_at FROM jump_bridge_sets WHERE id = ?").get(ownerA);
    first.close();

    expect(raw).toEqual({ expires_at: null });

    const second = new DatabaseSync(path);
    const found = await new SqliteJumpBridgeSetRepository(second).get(ownerA);
    second.close();

    expect(found).toEqual(bridgeSet(ownerA));
  });

  it("reads a row of another shape as unsaved", async () => {
    const db = new DatabaseSync(":memory:");
    const store = new SqliteJumpBridgeSetRepository(db);
    db.prepare(
      "INSERT INTO jump_bridge_sets (id, shape, body, expires_at) VALUES (?, 0, '{}', NULL)",
    ).run(ownerA);

    expect(await store.get(ownerA)).toBeNull();
  });

  it("throws for a row of the current shape that is not a valid JumpBridgeSet", async () => {
    const db = new DatabaseSync(":memory:");
    const store = new SqliteJumpBridgeSetRepository(db);
    db.prepare(
      "INSERT INTO jump_bridge_sets (id, shape, body, expires_at) VALUES (?, 1, '{}', NULL)",
    ).run(ownerA);

    await expect(store.get(ownerA)).rejects.toThrow();
  });
});
