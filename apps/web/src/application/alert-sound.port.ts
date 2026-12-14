/** `close`: in the character's system or next to it, heard as more urgent than `near`. */
export type AlertStrength = "near" | "close";

/** The sounds of the enemy alerts. */
export interface AlertSound {
  /** Whether a sound would be heard: a browser plays none before a click or key press. */
  ready(): boolean;
  /** Call from a click or key press: asks the browser to let the page play. */
  unlock(): void;
  /** Calls `changed` whenever `ready` may answer otherwise; returns what stops that. */
  subscribe(changed: () => void): () => void;
  play(strength: AlertStrength): void;
}
