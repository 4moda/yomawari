import type { UniverseFile } from "@yomawari/shared/universe";

/** The universe file (ADR 0007) as the screens need it. Implemented in infrastructure. */
export interface UniverseSource {
  /** Rejects when the file cannot be fetched or has another shape or format version. */
  load(): Promise<UniverseFile>;
}
