import { createStanding, type Standing, type StandingSource } from "./standing.value";

/** What kind of entity a contact is about. */
export type ContactTargetKind = "character" | "corporation" | "alliance";

const TARGET_KINDS: readonly string[] = ["character", "corporation", "alliance"];

/** An unvalidated contact: `targetId` is the id of a character, corporation or alliance. */
export interface ContactEntryInput {
  readonly targetKind: ContactTargetKind;
  readonly targetId: number;
  readonly standing: number;
}

export interface ContactEntry {
  readonly targetKind: ContactTargetKind;
  readonly targetId: number;
  readonly standing: Standing;
}

/**
 * The contacts of one source (entity ContactList in docs/domain/contexts.md). Immutable; no two
 * entries share the same `(targetKind, targetId)`.
 */
export interface ContactList {
  readonly source: StandingSource;
  readonly entries: readonly ContactEntry[];
}

export class DuplicateContactError extends Error {
  override readonly name = "DuplicateContactError";

  constructor(
    readonly targetKind: ContactTargetKind,
    readonly targetId: number,
  ) {
    super(`Duplicate contact ${targetKind} ${String(targetId)}`);
  }
}

/**
 * Validates and builds a frozen ContactList: the source and every `targetKind` are known, every
 * `targetId` is a positive integer, every standing is valid (all `RangeError`), and no
 * `(targetKind, targetId)` repeats (`DuplicateContactError`). Entries keep the given order.
 */
export function createContactList(
  source: StandingSource,
  entries: readonly ContactEntryInput[],
): ContactList {
  if (!TARGET_KINDS.includes(source)) {
    throw new RangeError(`Unknown contact source ${source}`);
  }
  const seen = new Set<string>();
  const valid = entries.map((entry): ContactEntry => {
    if (!TARGET_KINDS.includes(entry.targetKind)) {
      throw new RangeError(`Unknown contact target kind ${entry.targetKind}`);
    }
    if (!Number.isSafeInteger(entry.targetId) || entry.targetId <= 0) {
      throw new RangeError(
        `A contact target id must be a positive integer, got ${String(entry.targetId)}`,
      );
    }
    const key = `${entry.targetKind}:${String(entry.targetId)}`;
    if (seen.has(key)) {
      throw new DuplicateContactError(entry.targetKind, entry.targetId);
    }
    seen.add(key);
    return Object.freeze({
      targetKind: entry.targetKind,
      targetId: entry.targetId,
      standing: createStanding(entry.standing),
    });
  });
  return Object.freeze({ source, entries: Object.freeze(valid) });
}

/** The standing the list gives to a target, or `null` when the target is not in the list. */
export function standingOf(
  list: ContactList,
  targetKind: ContactTargetKind,
  targetId: number,
): Standing | null {
  const entry = list.entries.find((e) => e.targetKind === targetKind && e.targetId === targetId);
  return entry?.standing ?? null;
}
