/**
 * `close`: an enemy in the character's system or next to it, heard as more urgent than `near`.
 * `stopped`: no enemy, but the alerts themselves have stopped.
 */
export type AlertStrength = "near" | "close" | "stopped";

/** The sounds of the enemy alerts. */
export interface AlertSound {
  /** Whether a sound would be heard: a browser plays none before a click or key press. */
  ready(): boolean;
  /** Call from a click or key press: asks the browser to let the page play. */
  unlock(): void;
  /** Calls `changed` whenever `ready` or `volume` may answer otherwise; returns what stops that. */
  subscribe(changed: () => void): () => void;
  play(strength: AlertStrength): void;
  /** From 1 to 100, remembered in this browser: what suits depends on the computer's speakers. */
  volume(): number;
  setVolume(volume: number): void;
  /** Call from a click or key press: plays a sound, unlocking first, to let the volume be heard. */
  tryOut(): void;
}
