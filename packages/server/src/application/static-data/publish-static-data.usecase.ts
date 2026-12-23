import type { StaticDataName, StaticDataStore } from "./static-data-store.port";

export type ItemCounts = Readonly<Record<string, number>>;

export interface StaticDataFile {
  readonly name: StaticDataName;
  readonly content: object;
  /** Counts the items by kind. Throws unless the JSON has the shape that the readers expect. */
  readonly count: (json: unknown) => ItemCounts;
  /** The counts change with the time of day, so a smaller file is not a sign of a bad source. */
  readonly mayShrink?: true;
}

/** Writes the files that changed. Checks all of them before it writes any. */
export class PublishStaticDataUseCase {
  constructor(private readonly store: StaticDataStore) {}

  /** Returns the names of the written files. */
  async execute(files: readonly StaticDataFile[]): Promise<StaticDataName[]> {
    const changed: { name: StaticDataName; text: string }[] = [];
    for (const { name, content, count, mayShrink } of files) {
      // The same text as sde:import writes, so a deployed file of the same SDE build is unchanged.
      const text = `${JSON.stringify(content, null, 2)}\n`;
      const counts = count(JSON.parse(text));
      if (Object.values(counts).includes(0)) throw new Error(`${name} would be empty.`);
      const current = await this.store.current(name);
      if (current === text) continue;
      if (current !== null && !mayShrink) checkNotShrunk(name, countOrNull(count, current), counts);
      changed.push({ name, text });
    }
    for (const { name, text } of changed) await this.store.write(name, text);
    return changed.map(({ name }) => name);
  }
}

/** Null when the published file is unreadable: there is nothing to compare, so it is replaced. */
function countOrNull(count: StaticDataFile["count"], text: string): ItemCounts | null {
  try {
    return count(JSON.parse(text));
  } catch {
    return null;
  }
}

function checkNotShrunk(name: string, before: ItemCounts | null, after: ItemCounts): void {
  for (const [kind, old] of Object.entries(before ?? {})) {
    const next = after[kind] ?? 0;
    if (next * 10 <= old * 9)
      throw new Error(
        `${name} lost a tenth or more of its ${kind} (${String(old)} to ${String(next)}).`,
      );
  }
}
