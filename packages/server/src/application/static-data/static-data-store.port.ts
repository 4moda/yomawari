/** The files under /data/ that everyone reads (docs/cloud/architecture.md). */
export type StaticDataName = "universe.json" | "ships.json" | "sovereignty.json" | "activity.json";

export interface StaticDataStore {
  /** The published text, or null when there is no such file yet. Any other failure rejects. */
  current(name: StaticDataName): Promise<string | null>;
  write(name: StaticDataName, text: string): Promise<void>;
}
