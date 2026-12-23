import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { ownerIdForCharacter } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import { ConfirmCharacterOwnerUseCase } from "./confirm-character-owner.usecase";

const character = toCharacterId(90000001);
const ownerId = ownerIdForCharacter(character);

function setup(known?: string) {
  const hashes = new Map(known === undefined ? [] : [[ownerId, known]]);
  const deleteAllOf = vi.fn(() => Promise.resolve());
  const put = vi.fn((id: typeof ownerId, hash: string) => {
    hashes.set(id, hash);
    return Promise.resolve();
  });
  const use = new ConfirmCharacterOwnerUseCase(
    { get: (id) => Promise.resolve(hashes.get(id) ?? null), put, delete: () => Promise.resolve() },
    { deleteAllOf },
  );
  return { use, hashes, deleteAllOf, put };
}

const logged = vi.fn<(...args: unknown[]) => void>();
beforeEach(() => {
  logged.mockClear();
  vi.spyOn(console, "log").mockImplementation(logged);
  vi.spyOn(console, "warn").mockImplementation(logged);
});
afterEach(() => {
  expect(JSON.stringify(logged.mock.calls)).not.toMatch(/hash-[ab]/);
  vi.restoreAllMocks();
});

it("records the hash and deletes nothing at a first login, and for data without a record", async () => {
  const { use, hashes, deleteAllOf } = setup();
  await use.confirm(character, "hash-a");
  expect(hashes.get(ownerId)).toBe("hash-a");
  expect(deleteAllOf).not.toHaveBeenCalled();
});

it("deletes nothing for the same owner, and records it again so that it outlives the data", async () => {
  const { use, deleteAllOf, put } = setup("hash-a");
  await use.confirm(character, "hash-a");
  expect(deleteAllOf).not.toHaveBeenCalled();
  expect(put).toHaveBeenCalledOnce();
});

it("deletes nothing and keeps the record when EVE gives no hash", async () => {
  const { use, hashes, deleteAllOf } = setup("hash-a");
  await use.confirm(character, undefined);
  expect(hashes.get(ownerId)).toBe("hash-a");
  expect(deleteAllOf).not.toHaveBeenCalled();
  expect(logged).toHaveBeenCalledExactlyOnceWith(
    "EVE SSO gave no owner hash (event=owner_hash_missing)",
  );
});

it("deletes the previous owner's data before recording the new one, again after a failure", async () => {
  const { use, hashes, deleteAllOf } = setup("hash-a");
  const hooks = { onEnd: vi.fn() };
  deleteAllOf.mockRejectedValueOnce(new Error("store down"));
  await expect(use.confirm(character, "hash-b", hooks)).rejects.toThrow("store down");
  expect(hashes.get(ownerId)).toBe("hash-a");

  await use.confirm(character, "hash-b", hooks);
  expect(deleteAllOf).toHaveBeenCalledTimes(2);
  expect(deleteAllOf).toHaveBeenLastCalledWith(character, hooks);
  expect(hashes.get(ownerId)).toBe("hash-b");

  await use.confirm(character, "hash-b", hooks);
  expect(deleteAllOf).toHaveBeenCalledTimes(2);
});
