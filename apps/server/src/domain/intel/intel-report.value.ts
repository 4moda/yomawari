import type { SystemId } from "../../shared-kernel/system-id.value";

/** A line of an intel channel. */
export interface IntelMessage {
  readonly time: Date;
  readonly speaker: string;
  readonly text: string;
}

/** `notVisible` (nv) is a sighting too: the enemy is there but cannot be seen. */
export type IntelStatus = "sighting" | "notVisible" | "clear";

/** The extra words of a report that are kept. */
export type IntelNote = "gate" | "camp" | "bubble" | "cyno" | "ess" | "spike" | "docked" | "dscan";

/** What one line says. The speaker is left out on purpose (docs/domain/contexts.md). */
export interface IntelReport {
  readonly time: Date;
  /** Null when the line names no system; it may continue the speaker's last report. */
  readonly systemId: SystemId | null;
  /** The other end of the gate the enemy is at ("on X gate"). */
  readonly gateSystemId: SystemId | null;
  readonly status: IntelStatus;
  /** Character names, as written. */
  readonly pilots: readonly string[];
  /** One entry per ship written, so a type can repeat. */
  readonly shipTypeIds: readonly number[];
  /** The number of people written as "+N", "N+" or "xN"; null when none is. */
  readonly count: number | null;
  readonly notes: readonly IntelNote[];
}

/** The reading of one line: a report, or why it is not one. */
export type IntelLine =
  | { readonly kind: "report"; readonly report: IntelReport }
  | { readonly kind: "system" | "killmail" | "question" | "chat" };
